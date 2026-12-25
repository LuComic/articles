import type { PageServerLoad } from './$types.js';
import { getTopicFeed } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ url }) => {
	const topicSlug = url.searchParams.get('topic');
	return getTopicFeed(topicSlug);
};
