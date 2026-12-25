import { extractArticles, type ExtractionError, type UrlRow } from '@news/markdown-extraction';
import {
	buildDashboardData,
	toNewsArticle,
	toNewsCard,
	type DashboardData,
	type NewsArticle,
	type NewsCard
} from '$lib/newsDashboard.js';
import { getTopicBySlug, type TopicDefinition } from '$lib/topics.js';
import fetchedUrls from '../../../../../services/news-pipeline/extracting-urls/news_urls.json' with { type: 'json' };

const CACHE_TTL_MS = 20 * 60 * 1000;
const MAX_URLS_TO_EXTRACT = 24;

export type NewsCollection = {
	articles: NewsArticle[];
	bySlug: Map<string, NewsArticle>;
	errors: ExtractionError[];
	fetchedAt: string;
	expiresAt: number;
};

let cachedCollection: NewsCollection | null = null;
let inFlightLoad: Promise<NewsCollection> | null = null;

export async function getNewsCollection(forceRefresh = false): Promise<NewsCollection> {
	const now = Date.now();
	if (!forceRefresh && cachedCollection && cachedCollection.expiresAt > now) {
		return cachedCollection;
	}

	if (!inFlightLoad) {
		inFlightLoad = loadNewsCollection()
			.then((collection) => {
				cachedCollection = collection;
				return collection;
			})
			.finally(() => {
				inFlightLoad = null;
			});
	}

	return inFlightLoad;
}

async function loadNewsCollection(): Promise<NewsCollection> {
	const rows = (fetchedUrls as UrlRow[]).slice(0, MAX_URLS_TO_EXTRACT);
	const batch = await extractArticles(rows, {
		concurrency: 6,
		perDomainDelayMs: 200,
		timeoutMs: 12000
	});

	const seenUrls = new Set<string>();
	const articles: NewsArticle[] = [];

	for (const status of batch.urls) {
		if (!status.success || status.article_index === null) continue;
		const record = batch.articles[status.article_index];
		if (!record) continue;

		const article = toNewsArticle(record, status.row);
		if (seenUrls.has(article.url)) continue;
		seenUrls.add(article.url);
		articles.push(article);
	}

	const bySlug = new Map<string, NewsArticle>();
	for (const article of articles) {
		bySlug.set(article.slug, article);
	}

	return {
		articles,
		bySlug,
		errors: batch.errors,
		fetchedAt: batch.stats.finished_at,
		expiresAt: Date.now() + CACHE_TTL_MS
	};
}

export async function getDashboard(): Promise<DashboardData> {
	const collection = await getNewsCollection();
	return buildDashboardData(collection.articles, collection.fetchedAt, collection.errors);
}

export async function getArticleBySlug(slug: string): Promise<NewsArticle | null> {
	const collection = await getNewsCollection();
	return collection.bySlug.get(slug) ?? null;
}

export async function getRelatedArticles(article: NewsArticle, limit = 4): Promise<NewsCard[]> {
	const collection = await getNewsCollection();
	const others = collection.articles.filter((candidate) => candidate.slug !== article.slug);

	const sameTopic = others.filter((candidate) => candidate.topicSlug === article.topicSlug);
	const differentTopic = others.filter((candidate) => candidate.topicSlug !== article.topicSlug);

	return [...sameTopic, ...differentTopic].slice(0, limit).map(toNewsCard);
}

export async function getTopicFeed(topicSlug: string | null): Promise<{
	topic: TopicDefinition | null;
	articles: NewsCard[];
	topicCounts: Record<string, number>;
	errors: ExtractionError[];
}> {
	const collection = await getNewsCollection();
	const topicCounts: Record<string, number> = {};
	for (const article of collection.articles) {
		topicCounts[article.topicSlug] = (topicCounts[article.topicSlug] ?? 0) + 1;
	}

	const topic = getTopicBySlug(topicSlug);
	if (!topic) {
		return {
			topic: null,
			articles: [],
			topicCounts,
			errors: collection.errors
		};
	}

	const matching = collection.articles
		.filter((article) => article.topicSlug === topic.slug)
		.map(toNewsCard);

	return {
		topic,
		articles: matching,
		topicCounts,
		errors: collection.errors
	};
}

export async function searchNews(query: string): Promise<{
	query: string;
	results: NewsCard[];
	totalArticles: number;
}> {
	const trimmed = query.trim();
	const collection = await getNewsCollection();

	if (!trimmed) {
		return {
			query: '',
			results: [],
			totalArticles: collection.articles.length
		};
	}

	const terms = trimmed.toLocaleLowerCase('et-EE').split(/\s+/).filter(Boolean);

	const scored = collection.articles
		.map((article) => {
			const title = article.title.toLocaleLowerCase('et-EE');
			const source = `${article.sourceName} ${article.sourceDomain}`.toLocaleLowerCase('et-EE');
			const topic = article.topic.toLocaleLowerCase('et-EE');
			const summary = article.summary.toLocaleLowerCase('et-EE');
			const body = article.bodyText.toLocaleLowerCase('et-EE');

			let score = 0;
			for (const term of terms) {
				let termMatched = false;
				if (title.includes(term)) {
					score += 6;
					termMatched = true;
				}
				if (topic.includes(term)) {
					score += 4;
					termMatched = true;
				}
				if (source.includes(term)) {
					score += 4;
					termMatched = true;
				}
				if (summary.includes(term)) {
					score += 3;
					termMatched = true;
				}
				if (body.includes(term)) {
					score += 1;
					termMatched = true;
				}
				if (!termMatched) return null;
			}

			return { article, score };
		})
		.filter((entry): entry is { article: NewsArticle; score: number } => entry !== null)
		.sort((a, b) => b.score - a.score)
		.map((entry) => toNewsCard(entry.article));

	return {
		query: trimmed,
		results: scored,
		totalArticles: collection.articles.length
	};
}
