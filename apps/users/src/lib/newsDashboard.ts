import type { ArticleDbRow, ArticleEntities } from '@news/db';
import { buildArticleSlug, formatPublishedAt, isValidImageUrl } from '@news/db/formatting';
import { getTopicBySlug, type TopicSlug } from '$lib/topics.js';

export type DashboardError = {
	message: string;
	url?: string | null;
	source_domain?: string | null;
};

export type NewsCard = {
	id: number;
	aiSummary: string | null;
	keywords: string[];
	clusterId: string | null;
	slug: string;
	title: string;
	summary: string;
	sourceName: string;
	sourceDomain: string;
	publishedAt: string | null;
	publishedLabel: string;
	url: string;
	imageUrl: string | null;
	readMinutes: number;
	topic: string;
	topicSlug: TopicSlug;
};

export type PersonalizedNewsCard = NewsCard & {
	score: number;
	reasons: string[];
	bookmarked: boolean;
};

export type NewsArticle = NewsCard & {
	entities: ArticleEntities;
	lead: string | null;
	author: string | null;
	bodyText: string;
	bodyMarkdown: string;
	tags: string[];
	images: string[];
	retrievedAt: string;
};

export type DashboardData = {
	lead: NewsCard | null;
	latest: NewsCard[];
	moreNews: NewsCard[];
	topicCounts: Record<string, number>;
	totalArticles: number;
	fetchedAt: string;
	errors: DashboardError[];
};

export { buildArticleSlug, formatPublishedAt, isValidImageUrl };

export function fromDbArticle(row: ArticleDbRow): NewsArticle {
	const topic = getTopicBySlug(row.topic_slug);
	const topicSlug: TopicSlug = topic?.slug ?? 'valitsus';
	const topicLabel = topic?.label ?? row.topic_label ?? 'Valitsus';

	return {
		id: row.id,
		aiSummary: row.ai_summary,
		keywords: row.keywords,
		clusterId: row.cluster_id,
		entities: row.entities,
		slug: row.slug,
		title: row.title,
		summary: row.ai_summary || row.summary,
		lead: row.lead,
		author: row.author,
		sourceName: row.source_name,
		sourceDomain: row.source_domain,
		publishedAt: row.published_at,
		publishedLabel: formatPublishedAt(row.published_at),
		url: row.final_url || row.url,
		imageUrl: row.image_url,
		images: row.images,
		readMinutes: row.read_minutes,
		topic: topicLabel,
		topicSlug,
		bodyText: row.body_text,
		bodyMarkdown: row.body_markdown,
		tags: row.tags,
		retrievedAt: row.retrieved_at
	};
}

export function toNewsCard(article: NewsArticle): NewsCard {
	return {
		id: article.id,
		aiSummary: article.aiSummary,
		keywords: article.keywords,
		clusterId: article.clusterId,
		slug: article.slug,
		title: article.title,
		summary: article.summary,
		sourceName: article.sourceName,
		sourceDomain: article.sourceDomain,
		publishedAt: article.publishedAt,
		publishedLabel: article.publishedLabel,
		url: article.url,
		imageUrl: article.imageUrl,
		readMinutes: article.readMinutes,
		topic: article.topic,
		topicSlug: article.topicSlug
	};
}

export function buildDashboardData(
	articles: NewsArticle[],
	fetchedAt: string,
	errors: DashboardError[],
	options?: {
		topicCounts?: Record<string, number>;
		totalArticles?: number;
	}
): DashboardData {
	const cards = articles.map(toNewsCard);
	const lead = cards[0] ?? null;
	const rest = lead ? cards.slice(1) : cards;
	const latest = rest.slice(0, 4);
	const moreNews = rest.slice(4, 10);

	const topicCounts = options?.topicCounts ?? {};
	if (!options?.topicCounts) {
		for (const card of cards) {
			topicCounts[card.topicSlug] = (topicCounts[card.topicSlug] ?? 0) + 1;
		}
	}

	return {
		lead,
		latest,
		moreNews,
		topicCounts,
		totalArticles: options?.totalArticles ?? cards.length,
		fetchedAt,
		errors
	};
}
