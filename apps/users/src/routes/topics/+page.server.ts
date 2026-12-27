import type { PageServerLoad } from './$types.js';
import { getTopicFeed } from '$lib/server/newsStore.js';

export const load: PageServerLoad = ({ url }) => getTopicFeed(url);
