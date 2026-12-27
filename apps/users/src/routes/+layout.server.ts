import { getUserEventArticleIds, isDatabaseConfigured } from '@news/db';
import { getUserId } from '$lib/server/userSession.js';
import type { LayoutServerLoad } from './$types.js';

export const load: LayoutServerLoad = async ({ cookies, depends, route, setHeaders }) => {
	depends('app:bookmarks');
	const userId = getUserId(cookies);
	const personal = userId || route.id === '/for-you' || route.id === '/saved';
	setHeaders({
		vary: 'Cookie',
		'cache-control': personal
			? 'private, no-store'
			: 'public, s-maxage=60, stale-while-revalidate=300'
	});
	return {
		savedIds:
			userId && isDatabaseConfigured() ? await getUserEventArticleIds(userId, 'bookmark') : []
	};
};
