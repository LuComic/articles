import { json } from '@sveltejs/kit';
import { checkDbHealth } from '@news/db';
import type { RequestHandler } from './$types.js';

export const GET: RequestHandler = async () => {
	const db = await checkDbHealth();
	return json(
		{
			ok: db.ok,
			db
		},
		{ status: db.ok ? 200 : 503 }
	);
};
