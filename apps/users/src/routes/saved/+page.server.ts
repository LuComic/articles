import { isDatabaseConfigured, listBookmarkedCards } from '@news/db';
import { getUserId } from '$lib/server/userSession.js';
import { toNewsCard } from '$lib/newsDashboard.js';
import type { PageServerLoad } from './$types.js';

export const load: PageServerLoad = async ({ cookies, depends }) => {
	depends('app:bookmarks');
	const userId = getUserId(cookies);
	const rows = userId && isDatabaseConfigured() ? await listBookmarkedCards(userId) : [];
	return { items: rows.map(toNewsCard) };
};
