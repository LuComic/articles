import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types.js';
import { renderArticleMarkdown } from '$lib/markdown.js';
import { getArticleBySlug, getClusterSiblings, getRelatedArticles } from '$lib/server/newsStore.js';

export const load: PageServerLoad = async ({ params }) => {
	const article = await getArticleBySlug(params.slug);
	if (!article) error(404, 'Artiklit ei leitud');
	const bodyHtml = renderArticleMarkdown(article.bodyMarkdown, article.title, article.lead);
	const [related, clusterSiblings] = await Promise.all([
		getRelatedArticles(article, 8),
		getClusterSiblings(article, 5)
	]);
	return { article, bodyHtml, clusterSiblings, related };
};
