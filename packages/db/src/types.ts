export type UrlStatus = 'pending' | 'processing' | 'done' | 'failed';
export type CrawlJobType = 'sources' | 'urls' | 'sync' | 'extract' | 'enrich';
export type CrawlRunStatus = 'running' | 'ok' | 'error';

export interface SourceRow {
	id: number;
	domain: string;
	name: string;
	organization_type: string | null;
	website: string | null;
	rank: number | null;
	routes: unknown[];
	active: boolean;
	last_discovered_at: string | null;
	created_at: string;
	updated_at: string;
}

export interface DiscoveredUrlRow {
	id: number;
	source_id: number | null;
	url: string;
	canonical_url: string | null;
	source_domain: string | null;
	source_name: string | null;
	route_url: string | null;
	route_type: string | null;
	feed_urls: string[];
	discovered_title: string | null;
	discovered_published_at: string | null;
	discovered_modified_at: string | null;
	discovered_language: string | null;
	discovery_method: string | null;
	status: UrlStatus;
	attempts: number;
	last_error: string | null;
	next_retry_at: string | null;
	discovered_at: string;
	updated_at: string;
}

export interface ArticleDbRow {
	id: number;
	url_id: number | null;
	source_id: number | null;
	slug: string;
	url: string;
	final_url: string | null;
	source_domain: string;
	source_name: string;
	title: string;
	lead: string | null;
	summary: string;
	author: string | null;
	body_text: string;
	body_markdown: string;
	tags: string[];
	language: string | null;
	images: string[];
	image_url: string | null;
	links: string[];
	topic_slug: string;
	topic_label: string;
	read_minutes: number;
	published_at: string | null;
	modified_at: string | null;
	retrieved_at: string;
	extraction_method: string | null;
	extraction_confidence: string | null;
	content_hash: string | null;
	ai_summary: string | null;
	keywords: string[];
	entities: ArticleEntities;
	enriched_at: string | null;
	enrichment_attempts: number;
	enrichment_error: string | null;
	enrichment_model: string | null;
	cluster_id: string | null;
	created_at: string;
	updated_at: string;
}

export interface CrawlRunRow {
	id: number;
	job_type: CrawlJobType;
	status: CrawlRunStatus;
	started_at: string;
	finished_at: string | null;
	items_ok: number;
	items_failed: number;
	error_summary: string | null;
}

export interface UpsertSourceInput {
	domain: string;
	name: string;
	organizationType?: string | null;
	website?: string | null;
	rank?: number | null;
	routes?: unknown[];
	lastDiscoveredAt?: string | null;
}

export interface EnqueueUrlInput {
	url: string;
	sourceDomain?: string | null;
	sourceName?: string | null;
	routeUrl?: string | null;
	routeType?: string | null;
	feedUrls?: string[];
	discoveredTitle?: string | null;
	discoveredPublishedAt?: string | null;
	discoveredModifiedAt?: string | null;
	discoveredLanguage?: string | null;
	discoveryMethod?: string | null;
}

export interface UpsertArticleInput {
	urlId: number | null;
	sourceId: number | null;
	slug: string;
	url: string;
	finalUrl?: string | null;
	sourceDomain: string;
	sourceName: string;
	title: string;
	lead?: string | null;
	summary: string;
	author?: string | null;
	bodyText: string;
	bodyMarkdown: string;
	tags: string[];
	language?: string | null;
	images: string[];
	imageUrl?: string | null;
	links: string[];
	topicSlug: string;
	topicLabel: string;
	readMinutes: number;
	publishedAt?: string | null;
	modifiedAt?: string | null;
	retrievedAt: string;
	extractionMethod?: string | null;
	extractionConfidence?: string | null;
	contentHash?: string | null;
}

export interface ArticleEntities {
	organizations: string[];
	people: string[];
	locations: string[];
	laws: string[];
}

export interface ArticleEnrichmentUpdate {
	aiSummary: string | null;
	keywords: string[];
	entities: ArticleEntities;
	embedding: number[];
	enrichmentModel: string;
}

export type UserEventType = 'click' | 'read' | 'bookmark' | 'dismiss';

export interface UserProfileRow {
	user_id: string;
	followed_topics: string[];
	followed_keywords: string[];
	has_interest_embedding: boolean;
	created_at: string;
	updated_at: string;
}

export interface RecordUserEventInput {
	userId: string;
	articleId: number;
	eventType: UserEventType;
	dwellSeconds?: number | null;
}

export type CandidateArticleRow = ArticleDbRow & { semantic_similarity: number | null };

export interface RankedArticle {
	article: ArticleDbRow;
	score: number;
	semanticSimilarity: number | null;
	freshnessScore: number;
	topicKeywordScore: number;
	reasons: string[];
}
