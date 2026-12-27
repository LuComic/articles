import type { PageServerLoad } from './$types.js';
import { getTopicFeed } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ url, setHeaders }) => {
	setHeaders({
		'cache-control': 'public, s-maxage=60, stale-while-revalidate=300'
	});
	const topicSlug = url.searchParams.get('topic');
	return getTopicFeed(topicSlug);
};
