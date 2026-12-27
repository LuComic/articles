import { getUserEventArticleIds } from '@news/db';
import { getUserId } from '$lib/server/userSession.js';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types.js';
import { renderArticleMarkdown } from '$lib/markdown.js';
import { getArticleBySlug, getClusterSiblings, getRelatedArticles } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ params, cookies, setHeaders }) => {
	const article = await getArticleBySlug(params.slug);

	if (!article) {
		error(404, 'Artiklit ei leitud');
	}

	const userId = getUserId(cookies);
	setHeaders({
		vary: 'Cookie',
		'cache-control': userId
			? 'private, no-cache'
			: 'public, s-maxage=300, stale-while-revalidate=600'
	});

	const bodyHtml = renderArticleMarkdown(article.bodyMarkdown, article.title, article.lead);
	const [related, clusterSiblings, bookmarks] = await Promise.all([
		getRelatedArticles(article, 4),
		getClusterSiblings(article, 5),
		userId ? getUserEventArticleIds(userId, 'bookmark') : Promise.resolve<number[]>([])
	]);

	return {
		article,
		bodyHtml,
		clusterSiblings,
		isBookmarked: bookmarks.includes(article.id),
		related
	};
};
