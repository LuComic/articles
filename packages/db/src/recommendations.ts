import type {
	ArticleDbRow,
	CandidateArticleRow,
	RankedArticle,
	UserEventType,
	UserProfileRow
} from './types.js';

export function normalizeVector(vec: number[]): number[] {
	const norm = Math.hypot(...vec);
	return norm === 0 ? vec : vec.map((value) => value / norm);
}

export function formatPgVector(vec: number[]): string {
	if (!vec.length || !vec.every(Number.isFinite)) throw new Error('Invalid embedding');
	return '[' + vec.join(',') + ']';
}

export function parsePgVector(raw: unknown): number[] | null {
	if (typeof raw === 'string') {
		try {
			raw = JSON.parse(raw);
		} catch {
			return null;
		}
	}
	return Array.isArray(raw) && raw.length && raw.every(Number.isFinite) ? raw : null;
}

export function computeFreshnessScore(
	publishedAt: string | null,
	nowMs = Date.now(),
	halfLifeHours = 36
): number {
	if (!publishedAt || halfLifeHours <= 0) return 0;
	const ageHours = Math.max(0, nowMs - Date.parse(publishedAt)) / 3_600_000;
	return Number.isFinite(ageHours) ? 0.5 ** (ageHours / halfLifeHours) : 0;
}

type Preferences = Pick<UserProfileRow, 'followed_topics' | 'followed_keywords'>;
type ArticleMetadata = Pick<ArticleDbRow, 'topic_slug' | 'keywords' | 'tags' | 'title'>;

function matchPreferences(article: ArticleMetadata, profile: Preferences) {
	const topic = profile.followed_topics.includes(article.topic_slug);
	const title = article.title.toLowerCase();
	const terms = new Set([...article.keywords, ...article.tags].map((term) => term.toLowerCase()));
	const keyword = profile.followed_keywords.some((word) => {
		const term = word.trim().toLowerCase();
		return term.length > 0 && (terms.has(term) || title.includes(term));
	});
	return { topic, keyword, score: (Number(topic) + Number(keyword)) / 2 };
}

export function computeKeywordTopicScore(article: ArticleMetadata, profile: Preferences): number {
	return matchPreferences(article, profile).score;
}

const weights: Record<UserEventType, number> = { bookmark: 3, read: 1.5, click: 0.5, dismiss: -1 };

export function computeUserInterestEmbedding(
	events: Array<{
		eventType: UserEventType;
		dwellSeconds?: number | null;
		createdAt: string;
		embedding: number[];
	}>,
	nowMs = Date.now(),
	halfLifeDays = 14
): number[] | null {
	let sum: number[] | undefined;
	for (const { eventType, dwellSeconds, createdAt, embedding } of events) {
		const decay = computeFreshnessScore(createdAt, nowMs, halfLifeDays * 24);
		if (!decay || !parsePgVector(embedding) || !embedding.some(Boolean)) continue;
		sum ??= Array<number>(embedding.length).fill(0);
		if (sum.length !== embedding.length) continue;
		const weight = eventType === 'read' && (dwellSeconds ?? 0) >= 45 ? 2.2 : weights[eventType];
		for (let i = 0; i < sum.length; i++) sum[i] += embedding[i] * weight * decay;
	}
	// Dividing by total absolute weight has no effect after L2 normalization.
	return sum?.some(Boolean) ? normalizeVector(sum) : null;
}

export function rankPersonalizedCandidates(
	candidates: CandidateArticleRow[],
	profile: Preferences & Pick<UserProfileRow, 'has_interest_embedding'>,
	options: {
		limit?: number;
		nowMs?: number;
		maxPerSource?: number;
		dismissedArticleIds?: Set<number>;
	} = {}
): RankedArticle[] {
	const { limit = 20, nowMs = Date.now(), maxPerSource = 2, dismissedArticleIds } = options;
	const remaining = candidates
		.filter((row) => !dismissedArticleIds?.has(row.id))
		.map(({ semantic_similarity, ...article }) => {
			const semanticSimilarity = Number.isFinite(semantic_similarity) ? semantic_similarity : null;
			const freshnessScore = computeFreshnessScore(article.published_at, nowMs);
			const { topic, keyword, score: topicKeywordScore } = matchPreferences(article, profile);
			const reasons: string[] = [];
			if (semanticSimilarity !== null && semanticSimilarity >= 0.5)
				reasons.push('Sarnane sinu loetud uudistega');
			if (topic) reasons.push('Jälgitav teema');
			if (keyword) reasons.push('Vastab märksõnale');
			if (freshnessScore >= 0.5) reasons.push('Värske uudis');
			const base =
				semanticSimilarity === null
					? 0.5 * freshnessScore + 0.35 * topicKeywordScore
					: 0.45 * Math.max(0, Math.min(1, semanticSimilarity)) +
						0.3 * freshnessScore +
						0.15 * topicKeywordScore;
			return { article, semanticSimilarity, freshnessScore, topicKeywordScore, reasons, base };
		});

	const ranked: RankedArticle[] = [];
	const clusters = new Set<string>();
	const counts = new Map<string, number>();
	while (ranked.length < limit && remaining.length) {
		let best = -1;
		let bestScore = -Infinity;
		let bestCapped = true;
		for (const [i, candidate] of remaining.entries()) {
			const { article, semanticSimilarity, base } = candidate;
			if (article.cluster_id && clusters.has(article.cluster_id)) continue;
			const count = counts.get(article.source_domain) ?? 0;
			// Relax the top-12 cap only when every remaining source is capped.
			const capped = ranked.length < 12 && count >= maxPerSource;
			const score = base + (semanticSimilarity === null ? 0.15 : 0.1) / (1 + count);
			if (bestCapped !== capped ? !capped : score > bestScore) {
				best = i;
				bestScore = score;
				bestCapped = capped;
			}
		}
		if (best < 0) break;
		const [{ base, ...item }] = remaining.splice(best, 1);
		const { cluster_id, source_domain } = item.article;
		if (cluster_id) clusters.add(cluster_id);
		counts.set(source_domain, (counts.get(source_domain) ?? 0) + 1);
		ranked.push({ ...item, score: bestScore });
	}
	return ranked;
}
