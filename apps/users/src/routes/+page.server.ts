import type { PageServerLoad } from './$types.js';
import { getDashboard } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async () => {
	return getDashboard();
};
