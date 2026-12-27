import {
	getArticleBySlugFromDb,
	getLatestCrawlRun,
	getRelatedArticlesFromDb,
	getTopicCountsFromDb,
	getTotalArticleCount,
	isDatabaseConfigured,
	listArticlesByTopicFromDb,
	listRecentArticles,
	searchArticlesFromDb
} from '@news/db';
import {
	buildDashboardData,
	fromDbArticle,
	toNewsCard,
	type DashboardData,
	type DashboardError,
	type NewsArticle,
	type NewsCard
} from '$lib/newsDashboard.js';
import { getTopicBySlug, type TopicDefinition } from '$lib/topics.js';

function dbNotConfiguredError(): DashboardError {
	return {
		message: 'DATABASE_URL is not configured. Start PostgreSQL and run migrations + article-worker.'
	};
}

export async function getDashboard(): Promise<DashboardData> {
	if (!isDatabaseConfigured()) {
		return buildDashboardData([], new Date().toISOString(), [dbNotConfiguredError()]);
	}

	const [rows, topicCounts, totalArticles, latestRun] = await Promise.all([
		listRecentArticles(24),
		getTopicCountsFromDb(),
		getTotalArticleCount(),
		getLatestCrawlRun('extract')
	]);

	const articles = rows.map(fromDbArticle);
	const fetchedAt = latestRun?.finished_at ?? latestRun?.started_at ?? new Date().toISOString();
	const errors: DashboardError[] = latestRun?.error_summary
		? [{ message: latestRun.error_summary }]
		: [];

	return buildDashboardData(articles, fetchedAt, errors, {
		topicCounts,
		totalArticles
	});
}

export async function getArticleBySlug(slug: string): Promise<NewsArticle | null> {
	if (!isDatabaseConfigured()) return null;
	const row = await getArticleBySlugFromDb(slug);
	return row ? fromDbArticle(row) : null;
}

export async function getRelatedArticles(article: NewsArticle, limit = 4): Promise<NewsCard[]> {
	if (!isDatabaseConfigured()) return [];
	const rows = await getRelatedArticlesFromDb(article.slug, article.topicSlug, limit);
	return rows.map((row) => toNewsCard(fromDbArticle(row)));
}

export async function getTopicFeed(topicSlug: string | null): Promise<{
	topic: TopicDefinition | null;
	articles: NewsCard[];
	topicCounts: Record<string, number>;
	errors: DashboardError[];
}> {
	const topic = getTopicBySlug(topicSlug);

	if (!isDatabaseConfigured()) {
		return {
			topic,
			articles: [],
			topicCounts: {},
			errors: [dbNotConfiguredError()]
		};
	}

	const [topicCounts, rows] = await Promise.all([
		getTopicCountsFromDb(),
		topic ? listArticlesByTopicFromDb(topic.slug, 40) : Promise.resolve([])
	]);

	return {
		topic,
		articles: rows.map((row) => toNewsCard(fromDbArticle(row))),
		topicCounts,
		errors: []
	};
}

export async function searchNews(query: string): Promise<{
	query: string;
	results: NewsCard[];
	totalArticles: number;
}> {
	const trimmed = query.trim();

	if (!isDatabaseConfigured()) {
		return {
			query: trimmed,
			results: [],
			totalArticles: 0
		};
	}

	const { results, totalArticles } = await searchArticlesFromDb(trimmed, 30);
	return {
		query: trimmed,
		results: results.map((row) => toNewsCard(fromDbArticle(row))),
		totalArticles
	};
}
