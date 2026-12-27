import { resolve } from '$app/paths';
import type { UserEventType } from '@news/db';

export async function sendEvent(
	articleId: number,
	eventType: UserEventType,
	options: { dwellSeconds?: number; remove?: boolean } = {}
) {
	try {
		const response = await fetch(resolve('/api/events'), {
			method: options.remove ? 'DELETE' : 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ articleId, eventType, dwellSeconds: options.dwellSeconds }),
			keepalive: true
		});
		return response.ok;
	} catch {
		return false;
	}
}
