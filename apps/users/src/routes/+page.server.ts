import type { PageServerLoad } from './$types.js';
import { extractArticles, type UrlRow } from '@news/markdown-extraction';
import { buildDashboardData } from '$lib/newsDashboard.js';
import fetchedUrls from '../../../../services/news-pipeline/extracting-urls/news_urls.json' with { type: 'json' };

export const load: PageServerLoad = async () => {
	const rows = (fetchedUrls as UrlRow[]).slice(0, 16);
	const batch = await extractArticles(rows, {
		concurrency: 4,
		perDomainDelayMs: 250
	});

	const articles = batch.urls.flatMap((status) =>
		status.success && status.article_index !== null
			? [{ article: batch.articles[status.article_index], row: status.row }]
			: []
	);

	return buildDashboardData(articles, rows, batch.all_attempt_errors);
};
