import type { PageServerLoad } from './$types.js';
import { getDashboard } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ setHeaders }) => {
	setHeaders({
		'cache-control': 'public, s-maxage=60, stale-while-revalidate=300'
	});
	return getDashboard();
};
