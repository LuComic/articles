import { createHash } from 'node:crypto';
import {
	claimPendingUrls,
	finishCrawlRun,
	markUrlDone,
	markUrlFailed,
	markUrlPermanentlyFailed,
	releaseFailedClaim,
	startCrawlRun,
	upsertArticle,
	type DiscoveredUrlRow
} from '@news/db';
import {
	buildArticleSlug,
	buildSummary,
	cleanText,
	estimateReadMinutes,
	isValidImageUrl,
	safeHostname
} from '@news/db/formatting';
import { classifyTopic } from '@news/db/topics';
import { extractArticles, type UrlRow } from '@news/markdown-extraction';

export interface ExtractBatchOptions {
	batchSize?: number;
	concurrency?: number;
	perDomainDelayMs?: number;
	timeoutMs?: number;
	maxAttempts?: number;
}

const defaults = {
	claimPendingUrls,
	finishCrawlRun,
	markUrlDone,
	markUrlFailed,
	markUrlPermanentlyFailed,
	releaseFailedClaim,
	startCrawlRun,
	upsertArticle,
	extractArticles
};

export async function runExtractBatch(
	options: ExtractBatchOptions = {},
	deps = defaults
): Promise<{
	claimed: number;
	succeeded: number;
	failed: number;
}> {
	const batchSize = options.batchSize ?? Number(process.env.EXTRACT_BATCH_SIZE ?? '20');
	const concurrency = options.concurrency ?? Number(process.env.EXTRACT_CONCURRENCY ?? '4');
	const perDomainDelayMs =
		options.perDomainDelayMs ?? Number(process.env.EXTRACT_PER_DOMAIN_DELAY_MS ?? '350');
	const timeoutMs = options.timeoutMs ?? Number(process.env.EXTRACT_TIMEOUT_MS ?? '15000');
	const maxAttempts = options.maxAttempts ?? Number(process.env.EXTRACT_MAX_ATTEMPTS ?? '5');

	for (const [name, value] of Object.entries({ batchSize, concurrency, maxAttempts, timeoutMs })) {
		if (!Number.isSafeInteger(value) || value < 1)
			throw new RangeError(`${name} must be a positive integer`);
	}
	if (!Number.isFinite(perDomainDelayMs) || perDomainDelayMs < 0)
		throw new RangeError('Invalid perDomainDelayMs');
	const started = performance.now();
	const claimed = await deps.claimPendingUrls(batchSize, maxAttempts);
	if (claimed.length === 0) {
		console.log('[worker:extract] no pending URLs in queue');
		return { claimed: 0, succeeded: 0, failed: 0 };
	}

	let runId: number | undefined;
	let succeeded = 0;
	let failed = 0;
	const errorSamples: string[] = [];
	async function fail(row: DiscoveredUrlRow, message: string, permanent = false) {
		failed++;
		if (errorSamples.length < 5) errorSamples.push(`${row.url}: ${message.slice(0, 500)}`);
		try {
			if (permanent) await deps.markUrlPermanentlyFailed(row.id, message, maxAttempts);
			else await deps.markUrlFailed(row.id, message, row.attempts);
		} catch (error) {
			console.error(`[worker:extract] Failed to update URL ${row.id}`, String(error));
			try {
				await deps.releaseFailedClaim(row.id, row.attempts, permanent ? maxAttempts : null);
			} catch (fallbackError) {
				console.error(`[worker:extract] Failed to release URL ${row.id}`, String(fallbackError));
				errorSamples.push(`URL ${row.id} requires stale claim recovery`);
			}
		}
	}

	try {
		runId = await deps.startCrawlRun('extract');
		const urlInputs: UrlRow[] = claimed.map((row) => ({
			url: row.url,
			source_domain: row.source_domain,
			source_name: row.source_name,
			route_url: row.route_url,
			route_type: row.route_type,
			feed_urls: row.feed_urls,
			discovered_title: row.discovered_title,
			discovered_published_at: row.discovered_published_at,
			discovered_modified_at: row.discovered_modified_at,
			discovered_language: row.discovered_language,
			discovery_method: row.discovery_method
		}));
		// The extractor forwards HTTP status on onResult even when batch.urls omits it.
		const httpStatuses = new Map<string, number>();
		const batch = await deps.extractArticles(urlInputs, {
			concurrency,
			perDomainDelayMs,
			timeoutMs,
			onResult(event) {
				if ('httpStatus' in event && typeof event.httpStatus === 'number') {
					httpStatuses.set(event.row.url, event.httpStatus);
				}
			}
		});

		const byUrl = new Map(batch.urls.map((status) => [status.url, status]));
		for (const dbRow of claimed) {
			const status = byUrl.get(dbRow.url);
			if (!status?.success || status.article_index === null) {
				const errors = status?.errors ?? [];
				const httpStatus =
					httpStatuses.get(dbRow.url) ??
					(status && 'httpStatus' in status ? status.httpStatus : undefined);
				const terminal =
					httpStatus === 404 ||
					httpStatus === 410 ||
					errors.some(({ message }) => /\bHTTP\s+(404|410)\b/i.test(message));
				await fail(
					dbRow,
					errors.at(-1)?.message ||
						(httpStatus ? `HTTP ${httpStatus}` : 'Article extraction failed'),
					terminal
				);
				continue;
			}

			const record = batch.articles[status.article_index];
			if (!record) {
				await fail(dbRow, 'Missing extracted article record');
				continue;
			}

			try {
				const canonicalUrl = record.final_url || record.url;
				const sourceDomain =
					record.source_domain || dbRow.source_domain || safeHostname(canonicalUrl);
				const sourceName =
					record.source_name || dbRow.source_name || sourceDomain || 'Tundmatu allikas';
				const title =
					cleanText(record.title || dbRow.discovered_title) || 'Pealkirjata avalik teade';
				const lead = record.lead ? cleanText(record.lead) : null;
				const summary = buildSummary(lead, record.body_text);
				const topic = classifyTopic({
					sourceName,
					sourceDomain,
					title,
					lead,
					tags: record.tags
				});
				const validImages = record.images.filter(
					(candidate): candidate is string =>
						typeof candidate === 'string' && isValidImageUrl(candidate)
				);
				const contentHash = createHash('sha256')
					.update(`${title}\n${record.body_text}`)
					.digest('hex');

				await deps.upsertArticle({
					urlId: dbRow.id,
					sourceId: dbRow.source_id,
					slug: buildArticleSlug(title, canonicalUrl),
					url: canonicalUrl,
					finalUrl: record.final_url ?? canonicalUrl,
					sourceDomain,
					sourceName,
					title,
					lead,
					summary,
					author: record.author ? cleanText(record.author) : null,
					bodyText: record.body_text,
					bodyMarkdown: record.body_markdown || record.body_text,
					tags: record.tags ?? [],
					language: record.language ?? dbRow.discovered_language ?? null,
					images: validImages,
					imageUrl: validImages[0] ?? null,
					links: record.links ?? [],
					topicSlug: topic.slug,
					topicLabel: topic.label,
					readMinutes: estimateReadMinutes(record.body_text),
					publishedAt: record.published_at || dbRow.discovered_published_at || null,
					modifiedAt: record.modified_at || dbRow.discovered_modified_at || null,
					retrievedAt: record.retrieved_at,
					extractionMethod: record.extraction_method,
					extractionConfidence: record.extraction_confidence,
					contentHash
				});

				await deps.markUrlDone(dbRow.id, canonicalUrl);
				succeeded += 1;
			} catch (error) {
				await fail(dbRow, error instanceof Error ? error.message : String(error));
			}
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		for (const row of claimed.slice(succeeded + failed)) await fail(row, message);
		throw err;
	} finally {
		if (runId !== undefined)
			await deps.finishCrawlRun(runId, {
				status: !succeeded && failed ? 'error' : 'ok',
				itemsOk: succeeded,
				itemsFailed: failed,
				errorSummary: errorSamples.join(' | ') || null
			});
	}
	const total = Math.round(performance.now() - started);
	console.log(
		`[worker:extract] ${succeeded} ok, ${failed} failed, ${total}ms total, ${Math.round(total / claimed.length)}ms/URL`
	);
	return { claimed: claimed.length, succeeded, failed };
}
