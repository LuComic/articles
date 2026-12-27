import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardData, type NewsCard } from './newsDashboard.js';

const date = '2026-12-22T00:00:00Z';
function story(id: number, overrides: Partial<NewsCard> = {}): NewsCard {
	return {
		id,
		title: 'Uudis ' + id,
		slug: String(id),
		url: 'https://example.com/' + id,
		sourceName: 'Allikas',
		sourceDomain: 'example.com',
		publishedAt: date,
		publishedLabel: date,
		imageUrl: 'https://example.com/photo.jpg',
		summary: 'Sissejuhatus',
		aiSummary: null,
		keywords: [],
		clusterId: null,
		readMinutes: 2,
		topicSlug: 'majandus',
		topic: 'Majandus',
		...overrides
	};
}

test('the spotlight favors recent national coverage and keeps topics distinct', () => {
	const cards = [
		story(1),
		story(2, { topicSlug: 'valitsus', sourceDomain: 'valitsus.ee' }),
		story(3),
		story(4, {
			sourceDomain: 'riigikogu.ee',
			topicSlug: 'rahandus',
			publishedAt: '2026-11-01T00:00:00Z'
		})
	];
	const result = buildDashboardData(cards, date, []);
	assert.deepEqual(
		result.featured.map((item) => item.id),
		[2, 1]
	);
	assert.deepEqual(
		result.latest.map((item) => item.id),
		[1, 3, 4]
	);
	assert.equal(result.briefing.length, 0);
});

test('missing photos and dates preserve stories and only real summaries appear in the briefing', () => {
	const cards = Array.from({ length: 8 }, (_, id) =>
		story(id, { imageUrl: null, publishedAt: null, aiSummary: id % 2 ? 'Kokkuvõte' : null })
	);
	const result = buildDashboardData(cards, date, []);
	assert.equal(result.latest.length, 7);
	assert.ok(result.briefing.length > 0);
	assert.ok(result.briefing.every((item) => !!item.aiSummary));
	assert.ok(!result.latest.includes(result.featured[0]));
	assert.equal(result.topicCounts.majandus, 8);
	assert.deepEqual(buildDashboardData([], date, []).featured, []);
});
