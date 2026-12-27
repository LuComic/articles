import type { PageServerLoad } from './$types.js';
import { searchNews } from '$lib/server/newsStore.js';

export const load: PageServerLoad = ({ url }) => searchNews(url);
