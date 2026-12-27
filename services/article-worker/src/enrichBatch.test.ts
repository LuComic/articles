import { expect, test, mock } from 'bun:test';
import { runEnrichBatch } from './enrichBatch';
import { GeminiApiError } from './gemini';

type Dependencies = NonNullable<Parameters<typeof runEnrichBatch>[1]>;

function fixture() {
	const articles = [1, 2, 3, 4].map((id) => ({
		id,
		title: String(id),
		lead: null,
		language: null,
		source_name: 'News',
		body_text: 'text'
	}));
	return {
		getGeminiApiKey: () => 'test',
		listArticlesPendingEnrichment: async () => articles,
		startCrawlRun: async () => 1,
		finishCrawlRun: mock(async () => {}),
		enrichArticleWithGemini: async () => ({
			aiSummary: 'summary',
			keywords: [],
			model: 'test',
			entities: { organizations: [], people: [], locations: [], laws: [] }
		}),
		embedTextWithGemini: async () => [1],
		saveArticleEnrichment: mock(async () => {}),
		assignArticleCluster: async () => null,
		markArticleEnrichmentFailed: mock(async () => {}),
		recordClusteringFailure: mock(async () => {})
	} satisfies Dependencies;
}

test('concurrent articles share pacing and generate before embedding', async () => {
	const deps = fixture();
	const times: number[] = [];
	const events: string[] = [];
	let active = 0,
		peak = 0;
	const result = await runEnrichBatch(
		{ concurrency: 2, requestDelayMs: 10 },
		{
			...deps,
			async enrichArticleWithGemini(article, config) {
				peak = Math.max(peak, ++active);
				await config.beforeRequest!();
				times.push(performance.now());
				events.push('generate' + article.title);
				return deps.enrichArticleWithGemini();
			},
			async embedTextWithGemini(_, config, options) {
				await config.beforeRequest!();
				times.push(performance.now());
				events.push('embed' + options!.title);
				active--;
				return [1];
			}
		}
	);
	expect(result.succeeded).toBe(4);
	expect(peak).toBe(2);
	expect(times).toHaveLength(8);
	for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(8);
	for (const id of [1, 2, 3, 4])
		expect(events.indexOf('generate' + id)).toBeLessThan(events.indexOf('embed' + id));
});

test('auth breaker cancels peers and leaves the rest untouched', async () => {
	const deps = fixture();
	let calls = 0;
	const result = await runEnrichBatch(
		{ concurrency: 2 },
		{
			...deps,
			async enrichArticleWithGemini(_, config) {
				if (++calls === 1) throw new GeminiApiError('blocked', false, 403);
				return new Promise((_, reject) =>
					config.signal!.addEventListener('abort', () => reject(new Error('aborted')))
				);
			}
		}
	);
	expect(calls).toBe(2);
	expect(result).toMatchObject({ authError: true, processed: 1, failed: 1 });
	expect(deps.markArticleEnrichmentFailed).toHaveBeenCalledTimes(1);
	expect(deps.finishCrawlRun).toHaveBeenCalledWith(
		1,
		expect.objectContaining({ status: 'error', itemsFailed: 1 })
	);
});

test('clustering errors keep saved enrichment and are recorded separately', async () => {
	const deps = fixture();
	const result = await runEnrichBatch(
		{},
		{
			...deps,
			async assignArticleCluster() {
				throw new Error('cluster unavailable');
			}
		}
	);
	expect(result).toMatchObject({ succeeded: 4, failed: 0, clusterFailed: 4 });
	expect(deps.saveArticleEnrichment).toHaveBeenCalledTimes(4);
	expect(deps.recordClusteringFailure).toHaveBeenCalledTimes(4);
	expect(deps.markArticleEnrichmentFailed).not.toHaveBeenCalled();
});

test('shutdown finishes run without charging attempts', async () => {
	const deps = fixture();
	const controller = new AbortController();
	await runEnrichBatch(
		{ signal: controller.signal },
		{
			...deps,
			async enrichArticleWithGemini() {
				controller.abort();
				throw new Error('cancelled');
			}
		}
	);
	expect(deps.markArticleEnrichmentFailed).not.toHaveBeenCalled();
	expect(deps.finishCrawlRun).toHaveBeenCalledWith(
		1,
		expect.objectContaining({ status: 'error', itemsFailed: 0 })
	);
});
