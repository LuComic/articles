import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	enqueueDiscoveredUrls,
	finishCrawlRun,
	startCrawlRun,
	upsertSources,
	type EnqueueUrlInput,
	type UpsertSourceInput
} from '@news/db';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const DEFAULT_SOURCES_PATH = resolve(
	REPO_ROOT,
	'services/news-pipeline/finding-sources/public_sector_sources.json'
);
const DEFAULT_URLS_PATH = resolve(
	REPO_ROOT,
	'services/news-pipeline/extracting-urls/news_urls.json'
);

interface RawPipelineSource {
	organization?: {
		name?: string;
		type?: string | null;
	};
	rank?: number | null;
	website?: string | null;
	domain?: string;
	articles_news_routes?: unknown[];
}

interface RawPipelineSourcesFile {
	generated_at?: string;
	sources?: RawPipelineSource[];
}

interface RawPipelineUrl {
	url?: string;
	source_domain?: string | null;
	source_name?: string | null;
	route_url?: string | null;
	route_type?: string | null;
	feed_urls?: string[] | null;
	discovered_title?: string | null;
	discovered_published_at?: string | null;
	discovered_modified_at?: string | null;
	discovered_language?: string | null;
	discovery_method?: string | null;
}

export async function syncPipelineOutputs(): Promise<{
	sourcesUpserted: number;
	urlsInserted: number;
	urlsTotal: number;
}> {
	const sourcesPath = process.env.SOURCES_JSON_PATH || DEFAULT_SOURCES_PATH;
	const urlsPath = process.env.URLS_JSON_PATH || DEFAULT_URLS_PATH;

	const runId = await startCrawlRun('sync');

	try {
		let sourcesUpserted = 0;
		if (existsSync(sourcesPath)) {
			const raw = JSON.parse(await readFile(sourcesPath, 'utf8')) as RawPipelineSourcesFile;
			const generatedAt = raw.generated_at ?? new Date().toISOString();
			const sourceInputs: UpsertSourceInput[] = (raw.sources ?? [])
				.filter((item): item is RawPipelineSource & { domain: string } => Boolean(item.domain))
				.map((item) => ({
					domain: item.domain,
					name: item.organization?.name || item.domain,
					organizationType: item.organization?.type ?? null,
					website: item.website ?? null,
					rank: item.rank ?? null,
					routes: item.articles_news_routes ?? [],
					lastDiscoveredAt: generatedAt
				}));

			sourcesUpserted = await upsertSources(sourceInputs);
		} else {
			console.warn(`[worker:sync] sources file not found at ${sourcesPath}, skipping`);
		}

		let urlsInserted = 0;
		let urlsTotal = 0;
		if (existsSync(urlsPath)) {
			const rawUrls = JSON.parse(await readFile(urlsPath, 'utf8')) as RawPipelineUrl[];
			const urlInputs: EnqueueUrlInput[] = rawUrls
				.filter((item): item is RawPipelineUrl & { url: string } => Boolean(item.url))
				.map((item) => ({
					url: item.url,
					sourceDomain: item.source_domain ?? null,
					sourceName: item.source_name ?? null,
					routeUrl: item.route_url ?? null,
					routeType: item.route_type ?? null,
					feedUrls: Array.isArray(item.feed_urls) ? item.feed_urls : [],
					discoveredTitle: item.discovered_title ?? null,
					discoveredPublishedAt: item.discovered_published_at ?? null,
					discoveredModifiedAt: item.discovered_modified_at ?? null,
					discoveredLanguage: item.discovered_language ?? null,
					discoveryMethod: item.discovery_method ?? null
				}));

			const result = await enqueueDiscoveredUrls(urlInputs);
			urlsInserted = result.inserted;
			urlsTotal = result.total;
		} else {
			console.warn(`[worker:sync] urls file not found at ${urlsPath}, skipping`);
		}

		await finishCrawlRun(runId, {
			status: 'ok',
			itemsOk: sourcesUpserted + urlsInserted,
			itemsFailed: 0
		});

		console.log(
			`[worker:sync] upserted ${sourcesUpserted} sources, enqueued ${urlsInserted}/${urlsTotal} new URLs`
		);

		return { sourcesUpserted, urlsInserted, urlsTotal };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		await finishCrawlRun(runId, {
			status: 'error',
			itemsOk: 0,
			itemsFailed: 1,
			errorSummary: message
		});
		throw err;
	}
}
