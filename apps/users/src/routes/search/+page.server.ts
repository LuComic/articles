import type { PageServerLoad } from './$types.js';
import { searchNews } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ url }) => {
	const query = url.searchParams.get('q') ?? '';
	return searchNews(query);
};
