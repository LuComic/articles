import { expect, mock, test } from 'bun:test';
import { runExtractBatch } from './extractBatch';
import type { DiscoveredUrlRow } from '@news/db';
import type { extractArticles } from '@news/markdown-extraction';

function fixture() {
	const rows = [1, 2, 3].map(
		(id) => ({ id, attempts: 1, url: 'https://example.com/' + id }) as DiscoveredUrlRow
	);
	const urls = rows.map(({ url }, article_index) => ({
		url,
		success: true,
		article_index,
		errors: []
	}));
	const articles = rows.map(({ url }) => ({
		url,
		title: 'News',
		body_text: 'Body',
		images: [],
		tags: []
	}));
	return {
		claimPendingUrls: mock(async () => rows),
		startCrawlRun: async () => 1,
		finishCrawlRun: mock(async () => {}),
		extractArticles: async () =>
			({ urls, articles }) as unknown as Awaited<ReturnType<typeof extractArticles>>,
		releaseFailedClaim: mock(async () => {}),
		markUrlFailed: mock(async () => {}),
		markUrlPermanentlyFailed: mock(async () => {}),
		markUrlDone: mock(async () => {}),
		upsertArticle: async () => 1
	};
}

test('invalid options never claim rows', async () => {
	const deps = fixture();
	for (const value of [0, -1, 1.5, NaN, Infinity]) {
		await expect(runExtractBatch({ batchSize: value }, deps)).rejects.toThrow('batchSize');
		await expect(runExtractBatch({ concurrency: value }, deps)).rejects.toThrow('concurrency');
	}
	expect(deps.claimPendingUrls).not.toHaveBeenCalled();
});

test('terminal statuses and HTTP errors exhaust attempts, 500 remains retryable', async () => {
	const deps = fixture();
	const batch = await deps.extractArticles();
	batch.urls.forEach((status, i) => {
		status.success = false;
		if (!i) Object.assign(status, { httpStatus: 410 });
		else Object.assign(status, { errors: [{ message: i === 1 ? 'HTTP 404' : 'HTTP 500' }] });
	});
	const result = await runExtractBatch(
		{ maxAttempts: 7 },
		{ ...deps, extractArticles: async () => batch }
	);
	expect(result.failed).toBe(3);
	expect(deps.markUrlPermanentlyFailed).toHaveBeenCalledWith(1, 'HTTP 410', 7);
	expect(deps.markUrlPermanentlyFailed).toHaveBeenCalledWith(2, 'HTTP 404', 7);
	expect(deps.markUrlFailed).toHaveBeenCalledWith(3, 'HTTP 500', 1);
	expect(deps.finishCrawlRun).toHaveBeenCalledWith(
		1,
		expect.objectContaining({ status: 'error', itemsFailed: 3 })
	);
});

test('isolates write failures, retries failure persistence and continues', async () => {
	const deps = fixture();

	const result = await runExtractBatch(
		{},
		{
			...deps,
			async upsertArticle(input) {
				if (input.urlId === 1) throw new Error('write failed');
				return 1;
			},
			async markUrlFailed() {
				throw new Error('temporary');
			}
		}
	);
	expect(deps.releaseFailedClaim).toHaveBeenCalledWith(1, 1, null);
	expect(result).toEqual({ claimed: 3, succeeded: 2, failed: 1 });
	expect(deps.markUrlDone).toHaveBeenCalledTimes(2);
});

test('batch exceptions release all claims and finish the run', async () => {
	const deps = fixture();
	await expect(
		runExtractBatch(
			{},
			{
				...deps,
				async extractArticles() {
					throw new Error('extractor failed');
				}
			}
		)
	).rejects.toThrow('extractor failed');
	expect(deps.markUrlFailed).toHaveBeenCalledTimes(3);
	expect(deps.finishCrawlRun).toHaveBeenCalledWith(
		1,
		expect.objectContaining({ status: 'error', itemsFailed: 3 })
	);
});

test('uses HTTP status from extractor callback when batch status omits it', async () => {
	const deps = fixture();
	await runExtractBatch(
		{ maxAttempts: 5 },
		{
			...deps,
			async extractArticles(rows, options) {
				const batch = await deps.extractArticles();
				batch.urls[0].success = false;
				const event = {
					index: 1,
					total: rows.length,
					row: rows[0],
					record: null,
					errors: [],
					httpStatus: 404
				};
				await options?.onResult?.(event);
				return batch;
			}
		}
	);
	expect(deps.markUrlPermanentlyFailed).toHaveBeenCalledWith(1, 'HTTP 404', 5);
});
