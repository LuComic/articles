import { setTimeout as sleep } from 'node:timers/promises';
import {
	assignArticleCluster,
	finishCrawlRun,
	listArticlesPendingEnrichment,
	markArticleEnrichmentFailed,
	recordClusteringFailure,
	saveArticleEnrichment,
	startCrawlRun
} from '@news/db';
import {
	buildEmbeddingInput,
	embedTextWithGemini,
	enrichArticleWithGemini,
	GeminiApiError,
	getGeminiApiKey
} from './gemini.js';

export interface EnrichBatchOptions {
	batchSize?: number;
	maxAttempts?: number;
	requestDelayMs?: number;
	concurrency?: number;
	clusterThreshold?: number;
	clusterWindowHours?: number;
	shouldStop?: () => boolean;
	signal?: AbortSignal;
}

const defaults = {
	assignArticleCluster,
	finishCrawlRun,
	listArticlesPendingEnrichment,
	markArticleEnrichmentFailed,
	recordClusteringFailure,
	saveArticleEnrichment,
	startCrawlRun,
	embedTextWithGemini,
	enrichArticleWithGemini,
	getGeminiApiKey
};

// Serialize admission only. Requests can overlap, including across consecutive batches.
let lastStart = -Infinity;
let queue = Promise.resolve();
function pace(interval: number, signal?: AbortSignal) {
	const turn = queue.then(async () => {
		signal?.throwIfAborted();
		const remaining = Math.ceil(lastStart + interval - performance.now());
		if (remaining > 0) await sleep(remaining, undefined, { signal });
		signal?.throwIfAborted();
		lastStart = performance.now();
	});
	queue = turn.catch(() => {});
	return turn;
}

export async function runEnrichBatch(options: EnrichBatchOptions = {}, deps = defaults) {
	const result = {
		skipped: false,
		processed: 0,
		succeeded: 0,
		failed: 0,
		clustered: 0,
		clusterFailed: 0,
		authError: false,
		durationMs: 0
	};
	const apiKey = deps.getGeminiApiKey();
	if (!apiKey) {
		console.log('[worker:enrich] GEMINI_API_KEY not configured, skipping AI enrichment');
		return { ...result, skipped: true };
	}
	const {
		batchSize = Number(process.env.ENRICH_BATCH_SIZE ?? 10),
		maxAttempts = Number(process.env.ENRICH_MAX_ATTEMPTS ?? 5),
		concurrency = Number(process.env.ENRICH_CONCURRENCY ?? 2),
		requestDelayMs = Number(
			process.env.ENRICH_MIN_INTERVAL_MS ?? process.env.ENRICH_REQUEST_DELAY_MS ?? 750
		),
		clusterThreshold = Number(process.env.ENRICH_CLUSTER_THRESHOLD ?? 0.88),
		clusterWindowHours = Number(process.env.ENRICH_CLUSTER_WINDOW_HOURS ?? 72),
		shouldStop
	} = options;
	for (const [name, value] of Object.entries({ batchSize, maxAttempts, concurrency })) {
		if (!Number.isSafeInteger(value) || value < 1)
			throw new RangeError(`${name} must be a positive integer`);
	}
	if (!Number.isFinite(requestDelayMs) || requestDelayMs < 0)
		throw new RangeError('Invalid enrichment interval');

	const breaker = new AbortController();
	const signal = options.signal
		? AbortSignal.any([options.signal, breaker.signal])
		: breaker.signal;
	const config = {
		apiKey,
		embeddingDimensions: 1536,
		signal,
		beforeRequest: () => pace(requestDelayMs, signal)
	};
	const stopped = () => signal.aborted || shouldStop?.();
	if (stopped()) return result;
	const started = performance.now();
	const articles = await deps.listArticlesPendingEnrichment(batchSize, maxAttempts);
	if (!articles.length || stopped()) return result;
	const runId = await deps.startCrawlRun('enrich');
	const errorSamples: string[] = [];
	function report(id: number, message: string) {
		const sample = `Article ${id}: ${message.slice(0, 500)}`;
		console.error('[worker:enrich]', sample);
		if (errorSamples.length < 5) errorSamples.push(sample);
	}

	let next = 0;
	async function worker() {
		while (!stopped() && next < articles.length) {
			const {
				id,
				title,
				lead,
				language,
				source_name: sourceName,
				body_text: bodyText
			} = articles[next++];
			try {
				const { aiSummary, keywords, entities, model } = await deps.enrichArticleWithGemini(
					{ title, lead, language, sourceName, bodyText },
					config
				);
				if (stopped()) return;
				const input = buildEmbeddingInput({ title, aiSummary, keywords, sourceName });
				const embedding = await deps.embedTextWithGemini(input, config, { title });
				if (stopped()) return;
				await deps.saveArticleEnrichment(id, {
					aiSummary,
					keywords,
					entities,
					embedding,
					enrichmentModel: model
				});
			} catch (err) {
				if (signal.aborted) return;
				if (err instanceof GeminiApiError && err.authError) {
					result.authError = true;
					breaker.abort();
				}
				result.failed++;
				const message = err instanceof Error ? err.message : String(err);
				report(id, message);
				try {
					await deps.markArticleEnrichmentFailed(id, message);
				} catch (error) {
					report(id, 'Unable to record enrichment failure: ' + String(error));
				}
				continue;
			}
			result.succeeded++;
			try {
				const clusterId = await deps.assignArticleCluster(id, clusterThreshold, clusterWindowHours);
				if (clusterId !== null) result.clustered++;
			} catch (err) {
				result.clusterFailed++;
				const message = 'Clustering failed: ' + String(err);
				report(id, message);
				try {
					await deps.recordClusteringFailure(id, message);
				} catch (error) {
					report(id, 'Unable to record clustering failure: ' + String(error));
				}
			}
		}
	}
	try {
		await Promise.all(Array.from({ length: Math.min(concurrency, articles.length) }, worker));
	} finally {
		result.processed = result.succeeded + result.failed;
		result.durationMs = Math.round(performance.now() - started);
		if (options.signal?.aborted || shouldStop?.()) errorSamples.unshift('Worker shutting down');
		await deps.finishCrawlRun(runId, {
			status: errorSamples.length ? 'error' : 'ok',
			itemsOk: result.succeeded,
			itemsFailed: result.failed,
			errorSummary: errorSamples.join(' | ') || null
		});
	}
	const avg = Math.round(result.durationMs / Math.max(1, result.processed));
	console.log(
		`[worker:enrich] ${result.succeeded} ok, ${result.failed} failed, ${result.clustered} clustered, ${result.clusterFailed} clustering errors, ${result.durationMs}ms total, ${avg}ms/article`
	);
	return result;
}
