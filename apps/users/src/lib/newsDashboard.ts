import type { ArticleDbRow, ArticleEntities } from '@news/db';
import { buildArticleSlug, formatPublishedAt, isValidImageUrl } from '@news/db/formatting';
import {
	getTopicBySlug,
	TOPIC_DEFINITIONS,
	type TopicDefinition,
	type TopicSlug
} from './topics.js';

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
	featured: NewsCard[];
	latest: NewsCard[];
	briefing: NewsCard[];
	sections: { topic: TopicDefinition; items: NewsCard[] }[];
	topicCounts: Record<string, number>;
	totalArticles: number;
	fetchedAt: string;
	errors: DashboardError[];
};

export { buildArticleSlug, formatPublishedAt, isValidImageUrl };

type CardRow = Pick<
	ArticleDbRow,
	| 'id'
	| 'slug'
	| 'url'
	| 'final_url'
	| 'source_domain'
	| 'source_name'
	| 'title'
	| 'summary'
	| 'image_url'
	| 'topic_slug'
	| 'topic_label'
	| 'read_minutes'
	| 'published_at'
	| 'ai_summary'
	| 'keywords'
	| 'cluster_id'
>;

export function toNewsCard(row: CardRow): NewsCard {
	const topic = getTopicBySlug(row.topic_slug);
	const topicSlug: TopicSlug = topic?.slug ?? 'valitsus';
	const topicLabel = topic?.label ?? row.topic_label ?? 'Valitsus';

	return {
		id: row.id,
		aiSummary: row.ai_summary,
		keywords: row.keywords,
		clusterId: row.cluster_id,
		slug: row.slug,
		title: row.title.replace(/&#(\d{1,7});/g, (entity, code) =>
			Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : entity
		),
		summary: row.summary,
		sourceName: row.source_name,
		sourceDomain: row.source_domain,
		publishedAt: row.published_at,
		publishedLabel: formatPublishedAt(row.published_at),
		url: row.final_url || row.url,
		imageUrl: row.image_url?.replaceAll('&amp;', '&') ?? null,
		readMinutes: row.read_minutes,
		topic: topicLabel,
		topicSlug
	};
}

export function fromDbArticle(row: ArticleDbRow): NewsArticle {
	return {
		...toNewsCard(row),
		entities: row.entities,
		lead: row.lead,
		author: row.author,
		images: row.images,
		bodyText: row.body_text,
		bodyMarkdown: row.body_markdown,
		tags: row.tags,
		retrievedAt: row.retrieved_at
	};
}

export function buildDashboardData(
	cards: NewsCard[],
	fetchedAt: string,
	errors: DashboardError[],
	options?: {
		topicCounts?: Record<string, number>;
		totalArticles?: number;
	}
): DashboardData {
	// Within the newest three days of coverage, favor national decisions and
	// multi-source stories. Keep the remaining spotlight slots varied by topic.
	const newest = Date.parse(cards[0]?.publishedAt ?? '');
	const recent = cards.filter(
		(item) => newest - Date.parse(item.publishedAt ?? '') <= 3 * 86400000
	);
	const photos = recent.filter((item) => /\.(jpe?g|webp|avif)(\?|$)/i.test(item.imageUrl ?? ''));
	const candidates = recent.length ? recent : cards;
	const priority = (item: NewsCard) =>
		Number(photos.includes(item)) * 1.5 +
		Number(Boolean(item.clusterId)) +
		Number(/^(www\.)?(valitsus|riigikogu)\.ee$/.test(item.sourceDomain)) * 2 +
		Number(Boolean(item.aiSummary)) * 0.5;
	const featured: NewsCard[] = [];
	for (const item of [...candidates].sort((a, b) => priority(b) - priority(a))) {
		if (!featured.some((story) => story.topicSlug === item.topicSlug)) featured.push(item);
		if (featured.length === 5) break;
	}
	const rest = cards.filter((item) => item !== featured[0]);
	// Only curate the first visible row. Keep the rest in publication order.
	const firstRow = photos.filter((item) => item !== featured[0]).slice(0, 4);
	const latest = [...firstRow, ...rest.filter((item) => !firstRow.includes(item))].slice(0, 12);
	const briefing = rest
		.filter((item) => item.aiSummary && !latest.slice(0, 4).includes(item))
		.slice(0, 8);
	const shown = new Set([...latest.slice(0, 4), ...briefing.slice(0, 3)]);
	const sections = TOPIC_DEFINITIONS.map((topic) => {
		const stories = rest.filter((item) => item.topicSlug === topic.slug);
		const unseen = stories.filter((item) => !shown.has(item));
		return { topic, items: (unseen.length >= 4 ? unseen : stories).slice(0, 8) };
	}).filter(({ items }) => items.length);

	const topicCounts = options?.topicCounts ?? {};
	if (!options?.topicCounts) {
		for (const card of cards) {
			topicCounts[card.topicSlug] = (topicCounts[card.topicSlug] ?? 0) + 1;
		}
	}

	return {
		featured,
		latest,
		briefing,
		sections,
		topicCounts,
		totalArticles: options?.totalArticles ?? cards.length,
		fetchedAt,
		errors
	};
}
