import {
	getOrCreateUserProfile,
	isDatabaseConfigured,
	recomputeUserInterestEmbedding,
	updateUserPreferences
} from '@news/db';
import { json } from '@sveltejs/kit';
import { embedInterestQuery } from '$lib/server/geminiQuery.js';
import { publicProfile } from '$lib/server/newsStore.js';
import { getOrCreateUserId } from '$lib/server/userSession.js';
import { TOPIC_DEFINITIONS as TOPICS } from '$lib/topics.js';
import type { RequestHandler } from './$types.js';

const headers = { 'cache-control': 'private, no-store' };

export const GET: RequestHandler = async ({ cookies }) => {
	const profile = isDatabaseConfigured()
		? await getOrCreateUserProfile(getOrCreateUserId(cookies))
		: undefined;
	return json(publicProfile(profile), { headers });
};

function isStringList(value: unknown): value is string[] {
	return (
		Array.isArray(value) && value.every((item) => typeof item === 'string' && !item.includes('\0'))
	);
}

export const POST: RequestHandler = async ({ cookies, request }) => {
	if (!isDatabaseConfigured()) return json({ error: 'Database not configured' }, { status: 503 });
	const body =
		request.headers.get('content-type')?.split(';')[0] === 'application/json'
			? await request.json().catch(() => null)
			: null;
	if (!isStringList(body?.followedTopics) || !isStringList(body?.followedKeywords)) {
		return json({ error: 'Invalid preferences' }, { status: 400 });
	}
	const topics = TOPICS.filter((topic) => body.followedTopics.includes(topic.slug));
	const followedKeywords: string[] = [];
	const seen = new Set<string>();
	for (const value of body.followedKeywords) {
		const keyword = value.trim();
		const key = keyword.toLocaleLowerCase('et');
		if (!keyword || seen.has(key)) continue;
		seen.add(key);
		followedKeywords.push(keyword);
		if (followedKeywords.length === 15) break;
	}
	const userId = getOrCreateUserId(cookies);
	const interests = [...topics.map((topic) => topic.label), ...followedKeywords];
	const embedding = interests.length ? await embedInterestQuery(interests.join(', ')) : null;
	const preferences = { followedTopics: topics.map((topic) => topic.slug), followedKeywords };
	let profile;
	try {
		profile = await updateUserPreferences(userId, { ...preferences, interestEmbedding: embedding });
	} catch (error) {
		if (!embedding) throw error;
		// A mismatched vector dimension must not prevent saving the text preferences.
		profile = await updateUserPreferences(userId, preferences);
	}
	const recomputed = await recomputeUserInterestEmbedding(userId, embedding).catch(() => false);
	return json(
		{
			...publicProfile(profile),
			hasInterestEmbedding: recomputed || profile.has_interest_embedding
		},
		{ headers }
	);
};
