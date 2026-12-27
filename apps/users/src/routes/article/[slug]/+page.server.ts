import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types.js';
import { renderArticleMarkdown } from '$lib/markdown.js';
import { getArticleBySlug, getRelatedArticles } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ params, setHeaders }) => {
	const article = await getArticleBySlug(params.slug);

	if (!article) {
		error(404, 'Artiklit ei leitud');
	}

	setHeaders({
		'cache-control': 'public, s-maxage=300, stale-while-revalidate=600'
	});

	const bodyHtml = renderArticleMarkdown(article.bodyMarkdown, article.title, article.lead);
	const related = await getRelatedArticles(article, 4);

	return {
		article,
		bodyHtml,
		related
	};
};
