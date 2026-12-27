import { getSql } from './client.js';
import type {
	ArticleDbRow,
	CrawlJobType,
	CrawlRunRow,
	CrawlRunStatus,
	DiscoveredUrlRow,
	EnqueueUrlInput,
	UpsertArticleInput,
	UpsertSourceInput
} from './types.js';

function normalizeTimestamp(value: string | null | undefined): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	const parsed = Date.parse(trimmed);
	if (Number.isNaN(parsed)) return null;
	return new Date(parsed).toISOString();
}

function asStringArray(value: unknown): string[] {
	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === 'string');
	}
	return [];
}

function mapArticleRow(row: Record<string, unknown>): ArticleDbRow {
	return {
		id: Number(row.id),
		url_id: row.url_id === null || row.url_id === undefined ? null : Number(row.url_id),
		source_id: row.source_id === null || row.source_id === undefined ? null : Number(row.source_id),
		slug: String(row.slug),
		url: String(row.url),
		final_url: row.final_url ? String(row.final_url) : null,
		source_domain: String(row.source_domain),
		source_name: String(row.source_name),
		title: String(row.title),
		lead: row.lead ? String(row.lead) : null,
		summary: String(row.summary),
		author: row.author ? String(row.author) : null,
		body_text: String(row.body_text),
		body_markdown: String(row.body_markdown),
		tags: asStringArray(row.tags),
		language: row.language ? String(row.language) : null,
		images: asStringArray(row.images),
		image_url: row.image_url ? String(row.image_url) : null,
		links: asStringArray(row.links),
		topic_slug: String(row.topic_slug),
		topic_label: String(row.topic_label),
		read_minutes: Number(row.read_minutes ?? 1),
		published_at: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
		modified_at: row.modified_at ? new Date(String(row.modified_at)).toISOString() : null,
		retrieved_at: row.retrieved_at
			? new Date(String(row.retrieved_at)).toISOString()
			: new Date().toISOString(),
		extraction_method: row.extraction_method ? String(row.extraction_method) : null,
		extraction_confidence: row.extraction_confidence ? String(row.extraction_confidence) : null,
		content_hash: row.content_hash ? String(row.content_hash) : null,
		ai_summary: row.ai_summary ? String(row.ai_summary) : null,
		keywords: asStringArray(row.keywords),
		cluster_id: row.cluster_id ? String(row.cluster_id) : null,
		created_at: new Date(String(row.created_at)).toISOString(),
		updated_at: new Date(String(row.updated_at)).toISOString()
	};
}

// ---------------------------------------------------------------------------
// Read queries (used by apps/users)
// ---------------------------------------------------------------------------

export async function listRecentArticles(limit = 30): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			id, url_id, source_id, slug, url, final_url, source_domain, source_name,
			title, lead, summary, author, body_text, body_markdown, tags, language,
			images, image_url, links, topic_slug, topic_label, read_minutes,
			published_at, modified_at, retrieved_at, extraction_method,
			extraction_confidence, content_hash, ai_summary, keywords, cluster_id,
			created_at, updated_at
		FROM articles
		ORDER BY published_at DESC NULLS LAST, id DESC
		LIMIT ${limit}
	`;
	return rows.map((row) => mapArticleRow(row));
}

export async function getArticleBySlugFromDb(slug: string): Promise<ArticleDbRow | null> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			id, url_id, source_id, slug, url, final_url, source_domain, source_name,
			title, lead, summary, author, body_text, body_markdown, tags, language,
			images, image_url, links, topic_slug, topic_label, read_minutes,
			published_at, modified_at, retrieved_at, extraction_method,
			extraction_confidence, content_hash, ai_summary, keywords, cluster_id,
			created_at, updated_at
		FROM articles
		WHERE slug = ${slug}
		LIMIT 1
	`;
	return rows[0] ? mapArticleRow(rows[0]) : null;
}

/**
 * Returns related articles: uses pgvector cosine distance when embeddings exist,
 * otherwise falls back to same-topic + recency ordering.
 */
export async function getRelatedArticlesFromDb(
	articleSlug: string,
	topicSlug: string,
	limit = 4
): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		WITH target AS (
			SELECT id, embedding
			FROM articles
			WHERE slug = ${articleSlug}
			LIMIT 1
		)
		SELECT
			a.id, a.url_id, a.source_id, a.slug, a.url, a.final_url, a.source_domain,
			a.source_name, a.title, a.lead, a.summary, a.author, a.body_text,
			a.body_markdown, a.tags, a.language, a.images, a.image_url, a.links,
			a.topic_slug, a.topic_label, a.read_minutes, a.published_at, a.modified_at,
			a.retrieved_at, a.extraction_method, a.extraction_confidence,
			a.content_hash, a.ai_summary, a.keywords, a.cluster_id,
			a.created_at, a.updated_at
		FROM articles a
		CROSS JOIN target t
		WHERE a.id != t.id
		ORDER BY
			CASE
				WHEN t.embedding IS NOT NULL AND a.embedding IS NOT NULL
					THEN (a.embedding <=> t.embedding)
				ELSE 2.0
			END ASC,
			CASE WHEN a.topic_slug = ${topicSlug} THEN 0 ELSE 1 END ASC,
			a.published_at DESC NULLS LAST,
			a.id DESC
		LIMIT ${limit}
	`;
	return rows.map((row) => mapArticleRow(row));
}

export async function getTopicCountsFromDb(): Promise<Record<string, number>> {
	const sql = getSql();
	const rows = await sql<{ topic_slug: string; count: string }[]>`
		SELECT topic_slug, COUNT(*)::text AS count
		FROM articles
		GROUP BY topic_slug
	`;
	const counts: Record<string, number> = {};
	for (const row of rows) {
		counts[row.topic_slug] = Number(row.count);
	}
	return counts;
}

export async function listArticlesByTopicFromDb(
	topicSlug: string,
	limit = 40
): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			id, url_id, source_id, slug, url, final_url, source_domain, source_name,
			title, lead, summary, author, body_text, body_markdown, tags, language,
			images, image_url, links, topic_slug, topic_label, read_minutes,
			published_at, modified_at, retrieved_at, extraction_method,
			extraction_confidence, content_hash, ai_summary, keywords, cluster_id,
			created_at, updated_at
		FROM articles
		WHERE topic_slug = ${topicSlug}
		ORDER BY published_at DESC NULLS LAST, id DESC
		LIMIT ${limit}
	`;
	return rows.map((row) => mapArticleRow(row));
}

export async function searchArticlesFromDb(
	query: string,
	limit = 30
): Promise<{ results: ArticleDbRow[]; totalArticles: number }> {
	const sql = getSql();
	const [countRow] = await sql<{ count: string }[]>`
		SELECT COUNT(*)::text AS count FROM articles
	`;
	const totalArticles = Number(countRow?.count ?? 0);
	const trimmed = query.trim();
	if (!trimmed) {
		return { results: [], totalArticles };
	}

	const likePattern = `%${trimmed}%`;
	const rows = await sql`
		SELECT
			id, url_id, source_id, slug, url, final_url, source_domain, source_name,
			title, lead, summary, author, body_text, body_markdown, tags, language,
			images, image_url, links, topic_slug, topic_label, read_minutes,
			published_at, modified_at, retrieved_at, extraction_method,
			extraction_confidence, content_hash, ai_summary, keywords, cluster_id,
			created_at, updated_at,
			ts_rank_cd(search_tsv, websearch_to_tsquery('simple', ${trimmed})) AS rank
		FROM articles
		WHERE search_tsv @@ websearch_to_tsquery('simple', ${trimmed})
			OR title ILIKE ${likePattern}
			OR source_name ILIKE ${likePattern}
			OR summary ILIKE ${likePattern}
		ORDER BY rank DESC, published_at DESC NULLS LAST, id DESC
		LIMIT ${limit}
	`;

	return {
		results: rows.map((row) => mapArticleRow(row)),
		totalArticles
	};
}

export async function getTotalArticleCount(): Promise<number> {
	const sql = getSql();
	const [row] = await sql<{ count: string }[]>`
		SELECT COUNT(*)::text AS count FROM articles
	`;
	return Number(row?.count ?? 0);
}

export async function getLatestCrawlRun(jobType?: CrawlJobType): Promise<CrawlRunRow | null> {
	const sql = getSql();
	const rows = jobType
		? await sql<CrawlRunRow[]>`
				SELECT * FROM crawl_runs
				WHERE job_type = ${jobType}
				ORDER BY started_at DESC
				LIMIT 1
			`
		: await sql<CrawlRunRow[]>`
				SELECT * FROM crawl_runs
				ORDER BY started_at DESC
				LIMIT 1
			`;
	return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Write & queue queries (used by services/article-worker)
// ---------------------------------------------------------------------------

export async function upsertSources(inputs: UpsertSourceInput[]): Promise<number> {
	if (inputs.length === 0) return 0;
	const sql = getSql();
	let count = 0;

	for (const source of inputs) {
		const domain = source.domain.trim().toLowerCase();
		if (!domain) continue;
		const lastDiscoveredAt = normalizeTimestamp(source.lastDiscoveredAt);

		await sql`
			INSERT INTO sources (
				domain, name, organization_type, website, rank, routes, last_discovered_at, updated_at
			)
			VALUES (
				${domain},
				${source.name.trim() || domain},
				${source.organizationType ?? null},
				${source.website ?? null},
				${source.rank ?? null},
				${sql.json((source.routes ?? []) as postgres.JSONValue)},
				${lastDiscoveredAt},
				now()
			)
			ON CONFLICT (domain) DO UPDATE SET
				name = EXCLUDED.name,
				organization_type = COALESCE(EXCLUDED.organization_type, sources.organization_type),
				website = COALESCE(EXCLUDED.website, sources.website),
				rank = COALESCE(EXCLUDED.rank, sources.rank),
				routes = EXCLUDED.routes,
				last_discovered_at = COALESCE(EXCLUDED.last_discovered_at, sources.last_discovered_at),
				updated_at = now()
		`;
		count += 1;
	}

	return count;
}

export async function enqueueDiscoveredUrls(inputs: EnqueueUrlInput[]): Promise<{
	inserted: number;
	total: number;
}> {
	if (inputs.length === 0) return { inserted: 0, total: 0 };
	const sql = getSql();
	let inserted = 0;

	for (const item of inputs) {
		const url = item.url.trim();
		if (!url) continue;

		const domain = item.sourceDomain?.trim().toLowerCase() ?? null;
		const publishedAt = normalizeTimestamp(item.discoveredPublishedAt);
		const modifiedAt = normalizeTimestamp(item.discoveredModifiedAt);

		const rows = await sql<{ id: number }[]>`
			INSERT INTO discovered_urls (
				source_id, url, source_domain, source_name, route_url, route_type,
				feed_urls, discovered_title, discovered_published_at,
				discovered_modified_at, discovered_language, discovery_method
			)
			VALUES (
				(SELECT id FROM sources WHERE domain = ${domain} LIMIT 1),
				${url},
				${domain},
				${item.sourceName ?? null},
				${item.routeUrl ?? null},
				${item.routeType ?? null},
				${sql.json((item.feedUrls ?? []) as postgres.JSONValue)},
				${item.discoveredTitle ?? null},
				${publishedAt},
				${modifiedAt},
				${item.discoveredLanguage ?? null},
				${item.discoveryMethod ?? null}
			)
			ON CONFLICT (url) DO NOTHING
			RETURNING id
		`;

		if (rows.length > 0) inserted += 1;
	}

	return { inserted, total: inputs.length };
}

export async function claimPendingUrls(
	limit = 20,
	maxAttempts = 5
): Promise<DiscoveredUrlRow[]> {
	const sql = getSql();
	const rows = await sql<DiscoveredUrlRow[]>`
		WITH next_batch AS (
			SELECT id
			FROM discovered_urls
			WHERE
				(status = 'pending')
				OR (status = 'failed' AND attempts < ${maxAttempts} AND (next_retry_at IS NULL OR next_retry_at <= now()))
				OR (status = 'processing' AND updated_at < now() - interval '30 minutes')
			ORDER BY
				CASE WHEN status = 'pending' THEN 0 ELSE 1 END ASC,
				discovered_published_at DESC NULLS LAST,
				discovered_at DESC
			LIMIT ${limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE discovered_urls d
		SET
			status = 'processing',
			attempts = d.attempts + 1,
			updated_at = now()
		FROM next_batch
		WHERE d.id = next_batch.id
		RETURNING d.*
	`;
	return rows;
}

export async function markUrlDone(urlId: number, canonicalUrl?: string | null): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE discovered_urls
		SET
			status = 'done',
			canonical_url = COALESCE(${canonicalUrl ?? null}, canonical_url),
			last_error = NULL,
			next_retry_at = NULL,
			updated_at = now()
		WHERE id = ${urlId}
	`;
}

export async function markUrlFailed(
	urlId: number,
	errorMessage: string,
	attempts: number
): Promise<void> {
	const sql = getSql();
	// Exponential backoff: 15m, 30m, 1h, 2h, 4h...
	const delayMinutes = Math.min(24 * 60, 15 * Math.pow(2, Math.max(0, attempts - 1)));
	await sql`
		UPDATE discovered_urls
		SET
			status = 'failed',
			last_error = ${errorMessage.slice(0, 1000)},
			next_retry_at = now() + (${delayMinutes} * interval '1 minute'),
			updated_at = now()
		WHERE id = ${urlId}
	`;
}

export async function upsertArticle(input: UpsertArticleInput): Promise<number> {
	const sql = getSql();
	const publishedAt = normalizeTimestamp(input.publishedAt);
	const modifiedAt = normalizeTimestamp(input.modifiedAt);
	const retrievedAt = normalizeTimestamp(input.retrievedAt) ?? new Date().toISOString();

	const [row] = await sql<{ id: number }[]>`
		INSERT INTO articles (
			url_id, source_id, slug, url, final_url, source_domain, source_name,
			title, lead, summary, author, body_text, body_markdown, tags, language,
			images, image_url, links, topic_slug, topic_label, read_minutes,
			published_at, modified_at, retrieved_at, extraction_method,
			extraction_confidence, content_hash, updated_at
		)
		VALUES (
			${input.urlId},
			${input.sourceId},
			${input.slug},
			${input.url},
			${input.finalUrl ?? null},
			${input.sourceDomain},
			${input.sourceName},
			${input.title},
			${input.lead ?? null},
			${input.summary},
			${input.author ?? null},
			${input.bodyText},
			${input.bodyMarkdown},
			${input.tags},
			${input.language ?? null},
			${sql.json(input.images as postgres.JSONValue)},
			${input.imageUrl ?? null},
			${sql.json(input.links as postgres.JSONValue)},
			${input.topicSlug},
			${input.topicLabel},
			${input.readMinutes},
			${publishedAt},
			${modifiedAt},
			${retrievedAt},
			${input.extractionMethod ?? null},
			${input.extractionConfidence ?? null},
			${input.contentHash ?? null},
			now()
		)
		ON CONFLICT (url) DO UPDATE SET
			final_url = EXCLUDED.final_url,
			source_domain = EXCLUDED.source_domain,
			source_name = EXCLUDED.source_name,
			title = EXCLUDED.title,
			lead = EXCLUDED.lead,
			summary = EXCLUDED.summary,
			author = EXCLUDED.author,
			body_text = EXCLUDED.body_text,
			body_markdown = EXCLUDED.body_markdown,
			tags = EXCLUDED.tags,
			language = EXCLUDED.language,
			images = EXCLUDED.images,
			image_url = EXCLUDED.image_url,
			links = EXCLUDED.links,
			topic_slug = EXCLUDED.topic_slug,
			topic_label = EXCLUDED.topic_label,
			read_minutes = EXCLUDED.read_minutes,
			published_at = COALESCE(EXCLUDED.published_at, articles.published_at),
			modified_at = COALESCE(EXCLUDED.modified_at, articles.modified_at),
			retrieved_at = EXCLUDED.retrieved_at,
			extraction_method = EXCLUDED.extraction_method,
			extraction_confidence = EXCLUDED.extraction_confidence,
			content_hash = EXCLUDED.content_hash,
			updated_at = now()
		RETURNING id
	`;

	return Number(row.id);
}

export async function startCrawlRun(jobType: CrawlJobType): Promise<number> {
	const sql = getSql();
	const [row] = await sql<{ id: number }[]>`
		INSERT INTO crawl_runs (job_type, status)
		VALUES (${jobType}, 'running')
		RETURNING id
	`;
	return Number(row.id);
}

export async function finishCrawlRun(
	runId: number,
	result: {
		status: CrawlRunStatus;
		itemsOk: number;
		itemsFailed: number;
		errorSummary?: string | null;
	}
): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE crawl_runs
		SET
			status = ${result.status},
			finished_at = now(),
			items_ok = ${result.itemsOk},
			items_failed = ${result.itemsFailed},
			error_summary = ${result.errorSummary ?? null}
		WHERE id = ${runId}
	`;
}

import type postgres from 'postgres';
