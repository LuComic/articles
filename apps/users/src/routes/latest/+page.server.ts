import { getCollection } from '$lib/server/newsStore.js';
import type { PageServerLoad } from './$types.js';

export const load: PageServerLoad = ({ url }) => getCollection(url, false);
