import {
	getSql,
	isDatabaseConfigured,
	recordUserEvent,
	recomputeUserInterestEmbedding
} from '@news/db';
import { json } from '@sveltejs/kit';
import { getOrCreateUserId } from '$lib/server/userSession.js';
import type { RequestHandler } from './$types.js';

const handleEvent: RequestHandler = async ({ request, cookies }) => {
	if (!isDatabaseConfigured())
		return json({ ok: false, error: 'Database not configured' }, { status: 503 });
	const body =
		request.headers.get('content-type')?.split(';')[0] === 'application/json'
			? await request.json().catch(() => null)
			: null;
	const { articleId, eventType, dwellSeconds } = body ?? {};
	if (
		!Number.isSafeInteger(articleId) ||
		articleId <= 0 ||
		!['click', 'read', 'bookmark', 'dismiss'].includes(eventType) ||
		(request.method === 'DELETE' && eventType !== 'bookmark') ||
		(dwellSeconds !== undefined &&
			(!Number.isInteger(dwellSeconds) || dwellSeconds < 0 || dwellSeconds > 2147483647))
	) {
		return json({ ok: false, error: 'Invalid event' }, { status: 400 });
	}
	const userId = getOrCreateUserId(cookies);
	if (request.method === 'DELETE') {
		const sql = getSql();
		await sql`DELETE FROM user_events WHERE user_id = ${userId} AND article_id = ${articleId} AND event_type = 'bookmark'`;
	} else {
		try {
			await recordUserEvent({ userId, articleId, eventType, dwellSeconds });
		} catch (error) {
			if ((error as { code?: string }).code === '23503')
				return json({ ok: false, error: 'Article not found' }, { status: 404 });
			throw error;
		}
	}
	await recomputeUserInterestEmbedding(userId).catch(() => false);
	return json({ ok: true });
};

export const POST = handleEvent;
export const DELETE = handleEvent;
