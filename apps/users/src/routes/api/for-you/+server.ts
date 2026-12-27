import { json } from '@sveltejs/kit';
import { getPersonalizedFeed } from '$lib/server/newsStore.js';
import { getOrCreateUserId } from '$lib/server/userSession.js';
import type { RequestHandler } from './$types.js';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const limit = Number(url.searchParams.get('limit') ?? 20);
	const feed = await getPersonalizedFeed(
		getOrCreateUserId(cookies),
		Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20
	);
	return json(feed, { headers: { 'cache-control': 'private, no-store' } });
};
