import type postgres from 'postgres';
import { getSql } from './client.js';
import {
	computeUserInterestEmbedding,
	formatPgVector,
	parsePgVector,
	rankPersonalizedCandidates
} from './recommendations.js';
import type {
	ArticleEnrichmentUpdate,
	RankedArticle,
	RecordUserEventInput,
	UserEventType,
	UserProfileRow,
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

function mapCardRow(row: Record<string, unknown>) {
	return {
		id: Number(row.id),
		slug: String(row.slug),
		url: String(row.url),
		final_url: row.final_url ? String(row.final_url) : null,
		source_domain: String(row.source_domain),
		source_name: String(row.source_name),
		title: String(row.title),
		summary: String(row.summary),
		image_url: row.image_url ? String(row.image_url) : null,
		topic_slug: String(row.topic_slug),
		topic_label: String(row.topic_label),
		read_minutes: Number(row.read_minutes ?? 1),
		published_at: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
		ai_summary: row.ai_summary ? String(row.ai_summary) : null,
		keywords: asStringArray(row.keywords),
		cluster_id: row.cluster_id ? String(row.cluster_id) : null
	};
}

function mapArticleRow(row: Record<string, unknown>): ArticleDbRow {
	const entities = (row.entities ?? {}) as Record<string, unknown>;
	return {
		...mapCardRow(row),
		url_id: row.url_id === null || row.url_id === undefined ? null : Number(row.url_id),
		source_id: row.source_id === null || row.source_id === undefined ? null : Number(row.source_id),
		lead: row.lead ? String(row.lead) : null,
		author: row.author ? String(row.author) : null,
		body_text: String(row.body_text),
		body_markdown: String(row.body_markdown),
		tags: asStringArray(row.tags),
		language: row.language ? String(row.language) : null,
		images: asStringArray(row.images),
		links: asStringArray(row.links),
		modified_at: row.modified_at ? new Date(String(row.modified_at)).toISOString() : null,
		retrieved_at: row.retrieved_at
			? new Date(String(row.retrieved_at)).toISOString()
			: new Date().toISOString(),
		extraction_method: row.extraction_method ? String(row.extraction_method) : null,
		extraction_confidence: row.extraction_confidence ? String(row.extraction_confidence) : null,
		content_hash: row.content_hash ? String(row.content_hash) : null,
		entities: {
			organizations: asStringArray(entities.organizations),
			people: asStringArray(entities.people),
			locations: asStringArray(entities.locations),
			laws: asStringArray(entities.laws)
		},
		enriched_at: row.enriched_at ? new Date(String(row.enriched_at)).toISOString() : null,
		enrichment_attempts: Number(row.enrichment_attempts),
		enrichment_error: row.enrichment_error == null ? null : String(row.enrichment_error),
		enrichment_model: row.enrichment_model == null ? null : String(row.enrichment_model),
		created_at: new Date(String(row.created_at)).toISOString(),
		updated_at: new Date(String(row.updated_at)).toISOString()
	};
}

// ---------------------------------------------------------------------------
// Read queries (used by apps/users)
// ---------------------------------------------------------------------------

function articleColumns() {
	const sql = getSql();
	return sql`
		a.id, a.url_id, a.source_id, a.slug, a.url, a.final_url, a.source_domain,
		a.source_name, a.title, a.lead, a.summary, a.author, a.body_text,
		a.body_markdown, a.tags, a.language, a.images, a.image_url, a.links,
		a.topic_slug, a.topic_label, a.read_minutes, a.published_at, a.modified_at,
		a.retrieved_at, a.extraction_method, a.extraction_confidence,
		a.content_hash, a.ai_summary, a.keywords, a.cluster_id,
		a.entities, a.enriched_at, a.enrichment_attempts, a.enrichment_error, a.enrichment_model,
		a.created_at, a.updated_at
	`;
}

export async function listRecentArticles(limit = 30): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			${articleColumns()}
		FROM articles a
		ORDER BY published_at DESC NULLS LAST, id DESC
		LIMIT ${limit}
	`;
	return rows.map((row) => mapArticleRow(row));
}

export async function getArticleBySlugFromDb(slug: string): Promise<ArticleDbRow | null> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			${articleColumns()}
		FROM articles a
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
			SELECT id, embedding, cluster_id
			FROM articles a
			WHERE slug = ${articleSlug}
			LIMIT 1
		)
		SELECT
			${articleColumns()}
		FROM articles a
		CROSS JOIN target t
		WHERE a.id != t.id
			AND (t.cluster_id IS NULL OR a.cluster_id IS DISTINCT FROM t.cluster_id)
		ORDER BY
			(COALESCE(a.published_at, a.created_at) >= now() - interval '30 days') DESC,
			(a.embedding <=> t.embedding) ASC NULLS LAST,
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
		FROM articles a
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
	limit = 40,
	offset = 0
): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT
			${articleColumns()}
		FROM articles a
		WHERE topic_slug = ${topicSlug}
		ORDER BY published_at DESC NULLS LAST, id DESC
		LIMIT ${limit} OFFSET ${offset}
	`;
	return rows.map((row) => mapArticleRow(row));
}

export async function searchArticlesFromDb(
	query: string,
	limit = 30,
	offset = 0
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
			${articleColumns()},
			ts_rank_cd(search_tsv, websearch_to_tsquery('simple', ${trimmed})) AS rank
		FROM articles a
		WHERE search_tsv @@ websearch_to_tsquery('simple', ${trimmed})
			OR title ILIKE ${likePattern}
			OR source_name ILIKE ${likePattern}
			OR summary ILIKE ${likePattern}
			OR ${trimmed} = ANY(a.keywords || a.tags)
			OR a.entities::text ILIKE ${likePattern}
		ORDER BY rank DESC, published_at DESC NULLS LAST, id DESC
		LIMIT ${limit} OFFSET ${offset}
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

export async function claimPendingUrls(limit = 20, maxAttempts = 5): Promise<DiscoveredUrlRow[]> {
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

// Fallback for failed writes, including errors caused by unpersistable error text.
// Match only the original claim in case a write committed before the connection dropped.
export async function releaseFailedClaim(
	urlId: number,
	attempts: number,
	permanentLimit: number | null
): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE discovered_urls SET status = 'failed', last_error = 'Worker persistence failure',
			attempts = GREATEST(attempts, ${permanentLimit ?? attempts}),
			next_retry_at = CASE WHEN ${permanentLimit !== null} THEN NULL ELSE now() + interval '15 minutes' END,
			updated_at = now()
		WHERE id = ${urlId} AND status = 'processing' AND attempts = ${attempts}
	`;
}

export async function markUrlPermanentlyFailed(
	urlId: number,
	errorMessage: string,
	maxAttempts = 5
): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE discovered_urls SET status = 'failed', attempts = GREATEST(attempts, ${maxAttempts}),
			last_error = ${errorMessage.slice(0, 1000)}, next_retry_at = NULL, updated_at = now()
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

export async function failStaleCrawlRuns(sql = getSql(), staleMinutes = 30): Promise<number> {
	if (!Number.isSafeInteger(staleMinutes) || staleMinutes < 1) {
		throw new RangeError('staleMinutes must be a positive integer');
	}
	const result = await sql`
		UPDATE crawl_runs SET status = 'error', finished_at = now(),
			error_summary = 'Worker interrupted or run exceeded stale threshold'
		WHERE status = 'running' AND started_at < now() - ${staleMinutes} * interval '1 minute'
	`;
	return result.count;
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

// Enrichment and story clusters

type PendingArticle = Pick<
	ArticleDbRow,
	'id' | 'title' | 'lead' | 'language' | 'source_name' | 'body_text'
>;

export async function listArticlesPendingEnrichment(
	limit = 10,
	maxAttempts = 5
): Promise<PendingArticle[]> {
	const sql = getSql();
	const rows = await sql<PendingArticle[]>`
		SELECT id, title, lead, language, source_name, left(body_text, 6000) AS body_text
		FROM articles WHERE embedding IS NULL AND enrichment_attempts < ${maxAttempts}
		ORDER BY enrichment_attempts ASC, published_at DESC NULLS LAST, id DESC
		LIMIT ${limit}
	`;
	return rows.map((row) => ({ ...row, id: Number(row.id) }));
}

export async function saveArticleEnrichment(
	articleId: number,
	update: ArticleEnrichmentUpdate
): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE articles SET
			ai_summary = ${update.aiSummary}, keywords = ${update.keywords},
			entities = ${sql.json({ ...update.entities })},
			embedding = ${formatPgVector(update.embedding)}::vector,
			enriched_at = now(), enrichment_model = ${update.enrichmentModel},
			enrichment_error = NULL, updated_at = now()
		WHERE id = ${articleId}
	`;
}

export async function markArticleEnrichmentFailed(
	articleId: number,
	errorMessage: string
): Promise<void> {
	const sql = getSql();
	await sql`
		UPDATE articles SET enrichment_attempts = enrichment_attempts + 1,
			enrichment_error = ${errorMessage.slice(0, 1000)}, updated_at = now()
		WHERE id = ${articleId} AND embedding IS NULL
	`;
}

export async function recordClusteringFailure(articleId: number, message: string): Promise<void> {
	const sql = getSql();
	const result = await sql`
		UPDATE articles SET enrichment_error = ${message.slice(0, 1000)}, updated_at = now()
		WHERE id = ${articleId} AND embedding IS NOT NULL
	`;
	if (!result.count) throw new Error('No enriched article found for clustering failure');
}

export async function assignArticleCluster(
	articleId: number,
	similarityThreshold = 0.88,
	windowHours = 72
): Promise<string | null> {
	const sql = getSql();
	return sql.begin(async (tx) => {
		// Lock both rows in id order so concurrent workers reuse the latest cluster assignment.
		const pair = await tx<{ id: string; cluster_id: string | null }[]>`
			WITH nearest AS (
				SELECT a.id
				FROM articles t JOIN articles a ON a.id <> t.id
				WHERE t.id = ${articleId} AND t.embedding IS NOT NULL AND a.embedding IS NOT NULL
					AND abs(extract(epoch FROM (COALESCE(a.published_at, a.created_at)
						- COALESCE(t.published_at, t.created_at)))) <= ${windowHours}::float8 * 3600
					AND 1 - (a.embedding <=> t.embedding) >= ${similarityThreshold}
				ORDER BY a.embedding <=> t.embedding, a.id
				LIMIT 1
			)
			SELECT id, cluster_id FROM articles
			WHERE id = ${articleId} OR id = (SELECT id FROM nearest)
			ORDER BY id FOR UPDATE
		`;
		const current = pair.find((row) => Number(row.id) === articleId);
		if (current?.cluster_id) return current.cluster_id;
		if (pair.length !== 2) return null;
		const neighbor = pair.find((row) => Number(row.id) !== articleId)!;
		const clusterId = neighbor.cluster_id ?? crypto.randomUUID();
		await tx`
			UPDATE articles SET cluster_id = ${clusterId}, updated_at = now()
			WHERE id IN (${articleId}, ${neighbor.id}) AND cluster_id IS NULL
		`;
		return clusterId;
	});
}

export async function getClusterSiblingsFromDb(
	articleSlug: string,
	clusterId: string | null,
	limit = 5
): Promise<ArticleDbRow[]> {
	if (!clusterId) return [];
	const sql = getSql();
	const rows = await sql`
		SELECT ${articleColumns()} FROM articles a
		WHERE cluster_id = ${clusterId} AND slug <> ${articleSlug}
		ORDER BY published_at DESC NULLS LAST, id DESC LIMIT ${limit}
	`;
	return rows.map(mapArticleRow);
}

export async function listClusterDeduplicatedRecentArticles(limit = 30): Promise<ArticleDbRow[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT ${articleColumns()} FROM articles a
		WHERE a.cluster_id IS NULL OR a.id = (
			SELECT b.id FROM articles b WHERE b.cluster_id = a.cluster_id
			ORDER BY b.published_at DESC NULLS LAST, b.id DESC LIMIT 1
		)
		ORDER BY a.published_at DESC NULLS LAST, a.id DESC LIMIT ${limit}
	`;
	return rows.map(mapArticleRow);
}

// Card collections never render the full article body, media gallery or enrichment logs.
function cardColumns() {
	const sql = getSql();
	return sql`
		a.id, a.slug, a.url, a.final_url, a.source_domain, a.source_name, a.title,
		a.summary, a.image_url, a.topic_slug, a.topic_label, a.read_minutes,
		a.published_at, a.ai_summary, a.keywords, a.cluster_id
	`;
}

export async function listRecentCards(
	limit: number,
	{ summariesOnly = false, offset = 0, topic = null }: {
		summariesOnly?: boolean;
		offset?: number;
		topic?: string | null;
	} = {}
) {
	const sql = getSql();
	const rows = await sql`
		SELECT ${cardColumns()} FROM articles a
		WHERE (a.published_at IS NULL OR a.published_at <= now())
			AND (${!summariesOnly} OR NULLIF(btrim(a.ai_summary), '') IS NOT NULL)
			AND (${topic}::text IS NULL OR a.topic_slug = ${topic})
			AND (a.cluster_id IS NULL OR a.id = (
				SELECT b.id FROM articles b WHERE b.cluster_id = a.cluster_id
				AND (b.published_at IS NULL OR b.published_at <= now())
				AND (${!summariesOnly} OR NULLIF(btrim(b.ai_summary), '') IS NOT NULL)
				AND (${topic}::text IS NULL OR b.topic_slug = ${topic})
				ORDER BY b.published_at DESC NULLS LAST, b.id DESC LIMIT 1
			))
		ORDER BY a.published_at DESC NULLS LAST, a.id DESC LIMIT ${limit} OFFSET ${offset}
	`;
	return rows.map(mapCardRow);
}

export async function listBookmarkedCards(userId: string) {
	const sql = getSql();
	const rows = await sql`
		SELECT ${cardColumns()} FROM articles a JOIN (
			SELECT article_id, max(created_at) AS saved_at FROM user_events
			WHERE user_id = ${userId} AND event_type = 'bookmark' GROUP BY article_id
		) saved ON saved.article_id = a.id ORDER BY saved.saved_at DESC, a.id DESC
	`;
	return rows.map(mapCardRow);
}

// Profiles and personalization

function profileColumns() {
	const sql = getSql();
	return sql`user_id, followed_topics, followed_keywords,
		interest_embedding IS NOT NULL AS has_interest_embedding, created_at, updated_at`;
}

function mapProfile(row: postgres.Row): UserProfileRow {
	return {
		user_id: row.user_id,
		followed_topics: asStringArray(row.followed_topics),
		followed_keywords: asStringArray(row.followed_keywords),
		has_interest_embedding: row.has_interest_embedding,
		created_at: new Date(row.created_at).toISOString(),
		updated_at: new Date(row.updated_at).toISOString()
	};
}

export async function getOrCreateUserProfile(userId: string): Promise<UserProfileRow> {
	const sql = getSql();
	const [row] = await sql`SELECT ${profileColumns()} FROM user_profiles WHERE user_id = ${userId}`;
	return row ? mapProfile(row) : updateUserPreferences(userId, {});
}

export async function updateUserPreferences(
	userId: string,
	input: {
		followedTopics?: string[];
		followedKeywords?: string[];
		interestEmbedding?: number[] | null;
	}
): Promise<UserProfileRow> {
	const sql = getSql();
	const { followedTopics, followedKeywords, interestEmbedding } = input;
	const [row] = await sql`
		INSERT INTO user_profiles (user_id, followed_topics, followed_keywords, interest_embedding)
		VALUES (${userId}, ${followedTopics ?? []}::text[], ${followedKeywords ?? []}::text[],
			${interestEmbedding ? formatPgVector(interestEmbedding) : null}::vector)
		ON CONFLICT (user_id) DO UPDATE SET
			followed_topics = CASE WHEN ${followedTopics !== undefined} THEN EXCLUDED.followed_topics ELSE user_profiles.followed_topics END,
			followed_keywords = CASE WHEN ${followedKeywords !== undefined} THEN EXCLUDED.followed_keywords ELSE user_profiles.followed_keywords END,
			interest_embedding = CASE WHEN ${interestEmbedding !== undefined} THEN EXCLUDED.interest_embedding ELSE user_profiles.interest_embedding END,
			updated_at = now()
		RETURNING ${profileColumns()}
	`;
	return mapProfile(row);
}

export async function recordUserEvent(input: RecordUserEventInput): Promise<void> {
	const sql = getSql();
	await sql.begin(async (tx) => {
		await tx`INSERT INTO user_profiles (user_id) VALUES (${input.userId}) ON CONFLICT DO NOTHING`;
		await tx`
			INSERT INTO user_events (user_id, article_id, event_type, dwell_seconds)
			VALUES (${input.userId}, ${input.articleId}, ${input.eventType}, ${input.dwellSeconds ?? null})
		`;
	});
}

export async function getUserEventArticleIds(
	userId: string,
	eventType: UserEventType
): Promise<number[]> {
	const sql = getSql();
	const rows = await sql`
		SELECT DISTINCT article_id FROM user_events WHERE user_id = ${userId} AND event_type = ${eventType}
	`;
	return rows.map((row) => Number(row.article_id));
}

export async function recomputeUserInterestEmbedding(
	userId: string,
	fallbackEmbedding?: number[] | null
): Promise<boolean> {
	const sql = getSql();
	const rows = await sql`
		SELECT e.event_type, e.dwell_seconds, e.created_at, a.embedding::text AS embedding
		FROM user_events e JOIN articles a ON a.id = e.article_id
		WHERE e.user_id = ${userId} AND a.embedding IS NOT NULL
		ORDER BY e.created_at DESC, e.id DESC LIMIT 100
	`;
	const embedding =
		computeUserInterestEmbedding(
			rows.map((row) => ({
				eventType: row.event_type,
				dwellSeconds: row.dwell_seconds,
				createdAt: new Date(row.created_at).toISOString(),
				embedding: parsePgVector(row.embedding) ?? []
			}))
		) ?? fallbackEmbedding;
	if (!embedding) return false;
	await updateUserPreferences(userId, { interestEmbedding: embedding });
	return true;
}

export async function getPersonalizedFeedFromDb(
	userId: string,
	limit = 20
): Promise<{ profile: UserProfileRow; items: RankedArticle[] }> {
	const sql = getSql();
	const profile = await getOrCreateUserProfile(userId);
	const rows = await sql`
		SELECT ${articleColumns()}, 1 - (a.embedding <=> p.interest_embedding) AS semantic_similarity
		FROM articles a JOIN user_profiles p ON p.user_id = ${userId}
		WHERE COALESCE(a.published_at, a.created_at) BETWEEN now() - interval '14 days' AND now()
			AND NOT EXISTS (
				SELECT 1 FROM user_events e WHERE e.user_id = p.user_id
					AND e.article_id = a.id AND e.event_type = 'dismiss'
			)
		ORDER BY a.published_at DESC NULLS LAST, a.id DESC LIMIT 100
	`;
	const candidates = rows.map((row) => ({
		...mapArticleRow(row),
		semantic_similarity: row.semantic_similarity == null ? null : Number(row.semantic_similarity)
	}));
	return { profile, items: rankPersonalizedCandidates(candidates, profile, { limit }) };
}
