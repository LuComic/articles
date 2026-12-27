import { getPersonalizedFeed } from '$lib/server/newsStore.js';
import { getOrCreateUserId } from '$lib/server/userSession.js';
import { TOPIC_DEFINITIONS as TOPICS } from '$lib/topics.js';
import type { PageServerLoad } from './$types.js';

export const load: PageServerLoad = async ({ cookies, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	return { ...(await getPersonalizedFeed(getOrCreateUserId(cookies), 24)), topics: TOPICS };
};
