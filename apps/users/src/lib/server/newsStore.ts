import {
	getArticleBySlugFromDb,
	getClusterSiblingsFromDb,
	getPersonalizedFeedFromDb,
	getUserEventArticleIds,
	type UserProfileRow,
	getLatestCrawlRun,
	getRelatedArticlesFromDb,
	getTopicCountsFromDb,
	getTotalArticleCount,
	isDatabaseConfigured,
	listArticlesByTopicFromDb,
	listRecentCards,
	searchArticlesFromDb
} from '@news/db';
import {
	buildDashboardData,
	fromDbArticle,
	toNewsCard,
	type DashboardData,
	type DashboardError,
	type NewsArticle,
	type NewsCard,
	type PersonalizedNewsCard
} from '$lib/newsDashboard.js';
import { getTopicBySlug } from '$lib/topics.js';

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
		listRecentCards(72),
		getTopicCountsFromDb(),
		getTotalArticleCount(),
		getLatestCrawlRun('extract')
	]);

	const articles = rows.map(toNewsCard);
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
	return rows.map(toNewsCard);
}

const pageSize = 24;
function pagination(url: URL) {
	const page = Math.max(1, Math.min(10000, Math.trunc(Number(url.searchParams.get('page')) || 1)));
	return { page, offset: (page - 1) * pageSize };
}

export async function getTopicFeed(url: URL) {
	const topic = getTopicBySlug(url.searchParams.get('topic'));
	const { page, offset } = pagination(url);
	const [topicCounts, rows] = await Promise.all([
		isDatabaseConfigured() ? getTopicCountsFromDb() : ({} as Record<string, number>),
		isDatabaseConfigured() && topic ? listArticlesByTopicFromDb(topic.slug, pageSize, offset) : []
	]);
	return {
		topic,
		page,
		articles: rows.map(toNewsCard),
		topicCounts,
		hasNext: !!topic && offset + pageSize < topicCounts[topic.slug]
	};
}

export async function searchNews(url: URL) {
	const query = url.searchParams.get('q')?.trim() ?? '';
	const { page, offset } = pagination(url);
	const { results, totalArticles } = isDatabaseConfigured()
		? await searchArticlesFromDb(query, pageSize + 1, offset)
		: { results: [], totalArticles: 0 };
	return {
		query,
		page,
		hasNext: results.length > pageSize,
		totalArticles,
		results: results.slice(0, pageSize).map(toNewsCard)
	};
}

export async function getClusterSiblings(article: NewsArticle, limit = 5): Promise<NewsCard[]> {
	if (!isDatabaseConfigured() || !article.clusterId) return [];
	const rows = await getClusterSiblingsFromDb(article.slug, article.clusterId, limit);
	return rows.map(toNewsCard);
}

export function publicProfile(profile?: UserProfileRow) {
	return {
		followedTopics: profile?.followed_topics ?? [],
		followedKeywords: profile?.followed_keywords ?? [],
		hasInterestEmbedding: profile?.has_interest_embedding ?? false
	};
}

export async function getPersonalizedFeed(userId: string, limit = 20) {
	if (!isDatabaseConfigured()) return { profile: publicProfile(), items: [], bookmarkedIds: [] };
	const [feed, bookmarkedIds] = await Promise.all([
		getPersonalizedFeedFromDb(userId, limit),
		getUserEventArticleIds(userId, 'bookmark')
	]);
	const saved = new Set(bookmarkedIds);
	const items: PersonalizedNewsCard[] = feed.items.map(({ article, score, reasons }) => ({
		...toNewsCard(article),
		score,
		reasons,
		bookmarked: saved.has(article.id)
	}));
	return { profile: publicProfile(feed.profile), items, bookmarkedIds };
}

export async function getCollection(url: URL, summariesOnly: boolean) {
	const topic = getTopicBySlug(url.searchParams.get('topic'));
	const { page, offset } = pagination(url);
	const rows = isDatabaseConfigured()
		? await listRecentCards(pageSize + 1, {
				summariesOnly,
				topic: topic?.slug,
				offset
			})
		: [];
	return {
		page,
		topic,
		hasNext: rows.length > pageSize,
		items: rows.slice(0, pageSize).map(toNewsCard)
	};
}
