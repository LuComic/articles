/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
	computeFreshnessScore,
	computeKeywordTopicScore,
	computeUserInterestEmbedding,
	formatPgVector,
	normalizeVector,
	parsePgVector,
	rankPersonalizedCandidates
} from './recommendations.js';
import type { CandidateArticleRow, UserEventType } from './types.js';

const nowMs = Date.parse('2026-01-20T12:00:00Z');
const ago = (hours: number) => new Date(nowMs - hours * 3_600_000).toISOString();
const profile = {
	followed_topics: ['majandus'],
	followed_keywords: ['TALLINN'],
	has_interest_embedding: false
};

function candidate(id: number, overrides: Partial<CandidateArticleRow> = {}): CandidateArticleRow {
	return {
		id,
		slug: String(id),
		url: String(id),
		source_domain: 'a.ee',
		source_name: 'A',
		url_id: null,
		source_id: null,
		final_url: null,
		title: 'Uudis',
		summary: '',
		lead: null,
		body_text: '',
		body_markdown: '',
		tags: [],
		keywords: [],
		topic_slug: 'sport',
		topic_label: 'Sport',
		read_minutes: 1,
		language: 'et',
		author: null,
		links: [],
		image_url: null,
		images: [],
		published_at: ago(0),
		retrieved_at: ago(0),
		modified_at: null,
		created_at: ago(0),
		updated_at: ago(0),
		cluster_id: null,
		extraction_method: null,
		extraction_confidence: null,
		content_hash: null,
		entities: { organizations: [], people: [], locations: [], laws: [] },
		enriched_at: null,
		enrichment_attempts: 0,
		enrichment_error: null,
		enrichment_model: null,
		ai_summary: null,
		semantic_similarity: null,
		...overrides
	};
}

describe('vector helpers', () => {
	test('normalizes without modifying input and preserves zero vectors', () => {
		const input = [3, -4];
		expect(normalizeVector(input)).toEqual([0.6, -0.8]);
		expect(input).toEqual([3, -4]);
		const zero = [0, 0];
		expect(normalizeVector(zero)).toBe(zero);
	});

	test('round trips pgvector text and accepts native arrays', () => {
		const vec = [0.1, -0.2, 0];
		expect(formatPgVector(vec)).toBe('[0.1,-0.2,0]');
		expect(parsePgVector(formatPgVector(vec))).toEqual(vec);
		expect(parsePgVector(vec)).toEqual(vec);
		expect(parsePgVector('[1e-3, 2]')).toEqual([0.001, 2]);
	});

	test('rejects malformed, empty and non-finite vectors', () => {
		for (const raw of [null, {}, 'bad', '[1,]', '[]', '["1"]', [NaN], [Infinity], [null]]) {
			expect(parsePgVector(raw)).toBeNull();
		}
		expect(() => formatPgVector([NaN])).toThrow();
	});
});

test('freshness decays exponentially and handles missing or future dates', () => {
	expect(computeFreshnessScore(ago(36), nowMs)).toBe(0.5);
	expect(computeFreshnessScore(ago(24), nowMs, 12)).toBe(0.25);
	expect(computeFreshnessScore(ago(-12), nowMs)).toBe(1);
	expect(computeFreshnessScore(null, nowMs)).toBe(0);
	expect(computeFreshnessScore('invalid', nowMs)).toBe(0);
});

test('matches topics, keywords, tags and title without double counting', () => {
	const score = (fields: Partial<CandidateArticleRow>) =>
		computeKeywordTopicScore(candidate(1, fields), profile);
	expect(score({})).toBe(0);
	expect(score({ topic_slug: 'majandus' })).toBe(0.5);
	expect(score({ keywords: ['tallinn'] })).toBe(0.5);
	expect(score({ tags: ['Tallinn'] })).toBe(0.5);
	expect(score({ title: 'Tallinna linnavalitsus' })).toBe(0.5);
	expect(score({ topic_slug: 'majandus', title: 'Tallinn', tags: ['Tallinn'] })).toBe(1);
});

describe('interest embedding', () => {
	const event = (eventType: UserEventType, embedding: number[], hours = 0, dwellSeconds = 0) => ({
		eventType,
		embedding,
		createdAt: ago(hours),
		dwellSeconds
	});

	test('weights events, boosts long reads and subtracts dismissals', () => {
		const events = [
			event('bookmark', [1, 0]),
			event('click', [1, 0]),
			event('dismiss', [1, 0]),
			event('read', [0, 1], 0, 44),
			event('read', [0, 1], 0, 45)
		];
		expect(computeUserInterestEmbedding(events, nowMs)).toEqual(normalizeVector([2.5, 3.7]));
		expect(computeUserInterestEmbedding([event('dismiss', [1, 0])], nowMs)).toEqual([-1, 0]);
	});

	test('decays old events and ignores invalid or mismatched vectors', () => {
		const events = [
			event('click', [1, 0], 14 * 24),
			event('click', [0, 1]),
			event('bookmark', [1]),
			event('read', [NaN, 1])
		];
		expect(computeUserInterestEmbedding(events, nowMs)).toEqual(normalizeVector([1, 2]));
		expect(computeUserInterestEmbedding(events, nowMs, 7)).toEqual(normalizeVector([1, 4]));
	});

	test('returns null without a usable direction', () => {
		expect(computeUserInterestEmbedding([], nowMs)).toBeNull();
		expect(computeUserInterestEmbedding([event('click', [0, 0])], nowMs)).toBeNull();
		expect(
			computeUserInterestEmbedding(
				[event('read', [1]), event('click', [-1]), event('dismiss', [1])],
				nowMs
			)
		).toBeNull();
	});
});

describe('personalized ranking', () => {
	test('cold start combines recency, preferences and diversity', () => {
		const rows = [
			candidate(1),
			candidate(2, { topic_slug: 'majandus', tags: ['Tallinn'], published_at: ago(36) })
		];
		const items = rankPersonalizedCandidates(rows, profile, { nowMs, limit: 1 });
		expect(items).toHaveLength(1);
		expect(items[0].article.id).toBe(2);
		expect(items[0].score).toBeCloseTo(0.75);
		expect(items[0].reasons).toEqual(['Jälgitav teema', 'Vastab märksõnale', 'Värske uudis']);
	});

	test('clamps similarity and uses the hybrid formula', () => {
		const rows = [
			candidate(1, { semantic_similarity: -1 }),
			candidate(2, { semantic_similarity: 1.1 })
		];
		const items = rankPersonalizedCandidates(
			rows,
			{ ...profile, has_interest_embedding: true },
			{ nowMs }
		);
		expect(items[0].score).toBeCloseTo(0.85);
		expect(items[0].reasons).toContain('Sarnane sinu loetud uudistega');
		expect(items[1].score).toBeCloseTo(0.35);
	});

	test('excludes dismissals before selecting the best cluster member and retains unclustered rows', () => {
		const rows = [
			candidate(1, { cluster_id: 'a' }),
			candidate(2, { cluster_id: 'a', published_at: ago(72) }),
			candidate(3, { cluster_id: 'a', published_at: ago(12) }),
			candidate(4),
			candidate(5)
		];
		const items = rankPersonalizedCandidates(rows, profile, {
			nowMs,
			dismissedArticleIds: new Set([1])
		});
		expect(items.map((item) => item.article.id)).toEqual([4, 5, 3]);
	});

	test('prefers unseen sources and relaxes the cap after alternatives run out', () => {
		const rows = [
			candidate(1),
			candidate(2),
			candidate(3),
			candidate(4, { source_domain: 'b.ee', published_at: ago(120) })
		];
		const ids = (maxPerSource?: number) =>
			rankPersonalizedCandidates(rows, profile, { nowMs, maxPerSource }).map(
				(item) => item.article.id
			);
		expect(ids()).toEqual([1, 2, 4, 3]);
		expect(ids(1)).toEqual([1, 4, 2, 3]);
		rows[3].published_at = ago(0);
		expect(ids()).toEqual([1, 4, 2, 3]);
	});
});
