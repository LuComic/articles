import type { ArticleRecord, ExtractionError, UrlRow } from '@news/markdown-extraction';
import { classifyTopic, type TopicSlug } from '$lib/topics.js';

export type NewsCard = {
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

export type NewsArticle = NewsCard & {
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
	errors: ExtractionError[];
};

export type ArticleWithRow = {
	article: ArticleRecord;
	row: UrlRow;
};

export function toNewsArticle(article: ArticleRecord, row?: UrlRow): NewsArticle {
	const canonicalUrl = article.final_url || article.url;
	const sourceName =
		article.source_name || row?.source_name || article.source_domain || 'Tundmatu allikas';
	const sourceDomain = article.source_domain || row?.source_domain || safeHostname(canonicalUrl);
	const title = cleanText(article.title || row?.discovered_title) || 'Pealkirjata avalik teade';
	const publishedAt = article.published_at || row?.discovered_published_at || null;
	const topic = classifyTopic({
		sourceName,
		sourceDomain,
		title,
		lead: article.lead,
		tags: article.tags
	});

	const validImages = article.images.filter(
		(candidate): candidate is string => typeof candidate === 'string' && isValidImageUrl(candidate)
	);

	return {
		slug: buildArticleSlug(title, canonicalUrl),
		title,
		summary: summaryFor(article),
		lead: article.lead ? cleanText(article.lead) : null,
		author: article.author ? cleanText(article.author) : null,
		sourceName,
		sourceDomain,
		publishedAt,
		publishedLabel: formatPublishedAt(publishedAt),
		url: canonicalUrl,
		imageUrl: validImages[0] ?? null,
		images: validImages,
		readMinutes: Math.max(1, Math.ceil(article.body_text.length / 900)),
		topic: topic.label,
		topicSlug: topic.slug,
		bodyText: article.body_text,
		bodyMarkdown: article.body_markdown || article.body_text,
		tags: article.tags ?? [],
		retrievedAt: article.retrieved_at
	};
}

export function toNewsCard(article: NewsArticle): NewsCard {
	return {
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
	errors: ExtractionError[]
): DashboardData {
	const sorted = [...articles].sort((a, b) => {
		const diff = timestamp(b.publishedAt) - timestamp(a.publishedAt);
		if (diff !== 0) return diff;
		return b.bodyText.length - a.bodyText.length;
	});

	const cards = sorted.map(toNewsCard);
	const lead = cards[0] ?? null;
	const rest = lead ? cards.slice(1) : cards;
	const latest = rest.slice(0, 4);
	const moreNews = rest.slice(4, 10);

	const topicCounts: Record<string, number> = {};
	for (const card of cards) {
		topicCounts[card.topicSlug] = (topicCounts[card.topicSlug] ?? 0) + 1;
	}

	return {
		lead,
		latest,
		moreNews,
		topicCounts,
		totalArticles: cards.length,
		fetchedAt,
		errors
	};
}

export function buildArticleSlug(title: string, url: string): string {
	const base = title
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64)
		.replace(/-+$/, '');

	const hash = shortHash(url);
	return base ? `${base}-${hash}` : `artikkel-${hash}`;
}

export function formatPublishedAt(value: string | null): string {
	if (!value) return 'Avaldamisaeg puudub';

	const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
	const date = new Date(dateOnly ? `${value.trim()}T12:00:00Z` : value);
	if (Number.isNaN(date.getTime())) return value;

	if (dateOnly) {
		return new Intl.DateTimeFormat('et-EE', {
			day: '2-digit',
			month: 'long',
			year: 'numeric'
		}).format(date);
	}

	return new Intl.DateTimeFormat('et-EE', {
		day: '2-digit',
		month: 'long',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	}).format(date);
}

export function isValidImageUrl(value: string): boolean {
	try {
		const url = new URL(value);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;

		const pathname = url.pathname.toLowerCase();
		if (pathname.endsWith('.svg') || pathname.endsWith('.ico')) return false;
		if (!pathname.includes('.')) return true;

		return /\.(avif|gif|jpe?g|png|webp)$/.test(pathname);
	} catch {
		return false;
	}
}

function summaryFor(article: ArticleRecord): string {
	if (article.lead) return truncate(cleanText(article.lead), 200);

	const firstParagraph = article.body_text
		.split(/\n{2,}/)
		.map((part) => cleanText(part))
		.find((part) => part.length > 35);

	if (!firstParagraph) return 'Avalik teade, mille allikamaterjal on lugemiseks valmis.';

	return truncate(firstParagraph, 195);
}

function truncate(value: string, maxLength: number): string {
	if (value.length <= maxLength) return value;
	return `${value.slice(0, maxLength - 3).trimEnd()}...`;
}

function cleanText(value: string | null | undefined): string {
	if (!value) return '';
	return value
		.replace(/\u00ad/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function safeHostname(value: string): string {
	try {
		return new URL(value).hostname.replace(/^www\./, '');
	} catch {
		return 'allikas';
	}
}

function timestamp(value: string | null): number {
	if (!value) return 0;
	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? 0 : parsed;
}

function shortHash(value: string): string {
	let hash = 2166136261;
	for (let i = 0; i < value.length; i += 1) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36).slice(0, 6);
}
