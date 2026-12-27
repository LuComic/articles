import { setTimeout as sleep } from 'node:timers/promises';
import {
	assignArticleCluster,
	finishCrawlRun,
	listArticlesPendingEnrichment,
	markArticleEnrichmentFailed,
	saveArticleEnrichment,
	startCrawlRun
} from '@news/db';
import {
	buildEmbeddingInput,
	embedTextWithGemini,
	enrichArticleWithGemini,
	getGeminiApiKey,
	isGeminiConfigured
} from './gemini.js';

export interface EnrichBatchOptions {
	batchSize?: number;
	maxAttempts?: number;
	requestDelayMs?: number;
	clusterThreshold?: number;
	clusterWindowHours?: number;
	shouldStop?: () => boolean;
}

export async function runEnrichBatch(options: EnrichBatchOptions = {}) {
	const result = { skipped: false, processed: 0, succeeded: 0, failed: 0, clustered: 0 };
	if (!isGeminiConfigured()) {
		console.log('[worker:enrich] GEMINI_API_KEY not configured, skipping AI enrichment');
		return { ...result, skipped: true };
	}

	const config = { apiKey: getGeminiApiKey()!, embeddingDimensions: 1536 };
	const {
		batchSize = Number(process.env.ENRICH_BATCH_SIZE ?? '10'),
		maxAttempts = Number(process.env.ENRICH_MAX_ATTEMPTS ?? '5'),
		requestDelayMs = Number(process.env.ENRICH_REQUEST_DELAY_MS ?? '4500'),
		clusterThreshold = Number(process.env.ENRICH_CLUSTER_THRESHOLD ?? '0.88'),
		clusterWindowHours = Number(process.env.ENRICH_CLUSTER_WINDOW_HOURS ?? '72'),
		shouldStop
	} = options;

	const articles = await listArticlesPendingEnrichment(batchSize, maxAttempts);
	if (!articles.length) {
		console.log('[worker:enrich] no articles pending enrichment');
		return result;
	}

	const runId = await startCrawlRun('enrich');
	const errorSamples: string[] = [];
	try {
		for (const article of articles) {
			if (shouldStop?.()) break;
			result.processed += 1;
			try {
				const { title, lead, language, source_name: sourceName, body_text: bodyText } = article;
				const { aiSummary, keywords, entities, model } = await enrichArticleWithGemini(
					{ title, lead, language, sourceName, bodyText },
					config
				);
				const input = buildEmbeddingInput({ title, aiSummary, keywords, sourceName });
				const embedding = await embedTextWithGemini(input, config, {
					taskType: 'RETRIEVAL_DOCUMENT',
					title
				});
				await saveArticleEnrichment(article.id, {
					aiSummary, keywords, entities, embedding, enrichmentModel: model
				});
				const clusterId = await assignArticleCluster(article.id, clusterThreshold, clusterWindowHours);
				if (clusterId !== null) result.clustered += 1;
				result.succeeded += 1;
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				result.failed += 1;
				if (errorSamples.length < 5) errorSamples.push(`Article ${article.id}: ${message}`);
				await markArticleEnrichmentFailed(article.id, message);
			}

			if (result.processed < articles.length && requestDelayMs > 0 && !shouldStop?.()) {
				await sleep(requestDelayMs);
			}
		}
	} finally {
		await finishCrawlRun(runId, {
			status: result.failed ? 'error' : 'ok',
			itemsOk: result.succeeded,
			itemsFailed: result.failed,
			errorSummary: errorSamples.join(' | ') || null
		});
	}

	console.log(
		`[worker:enrich] processed ${result.processed} articles (${result.succeeded} ok, ${result.failed} failed, ${result.clustered} clustered)`
	);
	return result;
}
