import { createHash } from 'node:crypto';
import {
	claimPendingUrls,
	finishCrawlRun,
	markUrlDone,
	markUrlFailed,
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

export async function runExtractBatch(options: ExtractBatchOptions = {}): Promise<{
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

	const claimed = await claimPendingUrls(batchSize, maxAttempts);
	if (claimed.length === 0) {
		console.log('[worker:extract] no pending URLs in queue');
		return { claimed: 0, succeeded: 0, failed: 0 };
	}

	const runId = await startCrawlRun('extract');
	let succeeded = 0;
	let failed = 0;
	const errorSamples: string[] = [];

	try {
		const rowByUrl = new Map<string, DiscoveredUrlRow>();
		const urlInputs: UrlRow[] = claimed.map((row) => {
			rowByUrl.set(row.url, row);
			return {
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
			};
		});

		const batch = await extractArticles(urlInputs, {
			concurrency,
			perDomainDelayMs,
			timeoutMs
		});

		for (const status of batch.urls) {
			const dbRow = rowByUrl.get(status.url);
			if (!dbRow) continue;

			if (!status.success || status.article_index === null) {
				const errMsg =
					status.errors[status.errors.length - 1]?.message || 'Article extraction failed';
				await markUrlFailed(dbRow.id, errMsg, dbRow.attempts);
				failed += 1;
				if (errorSamples.length < 5) errorSamples.push(`${status.url}: ${errMsg}`);
				continue;
			}

			const record = batch.articles[status.article_index];
			if (!record) {
				await markUrlFailed(dbRow.id, 'Missing extracted article record', dbRow.attempts);
				failed += 1;
				continue;
			}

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

			await upsertArticle({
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

			await markUrlDone(dbRow.id, canonicalUrl);
			succeeded += 1;
		}

		await finishCrawlRun(runId, {
			status: 'ok',
			itemsOk: succeeded,
			itemsFailed: failed,
			errorSummary: errorSamples.length > 0 ? errorSamples.join(' | ') : null
		});

		console.log(
			`[worker:extract] processed ${claimed.length} URLs (${succeeded} ok, ${failed} failed)`
		);
		return { claimed: claimed.length, succeeded, failed };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		await finishCrawlRun(runId, {
			status: 'error',
			itemsOk: succeeded,
			itemsFailed: failed + 1,
			errorSummary: message
		});
		throw err;
	}
}
