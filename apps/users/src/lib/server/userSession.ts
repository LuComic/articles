import type { Cookies } from '@sveltejs/kit';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getUserId(cookies: Cookies): string | null {
	const id = cookies.get('news_uid');
	return id && uuid.test(id) ? id : null;
}

export function getOrCreateUserId(cookies: Cookies): string {
	const existing = getUserId(cookies);
	if (existing) return existing;
	const id = crypto.randomUUID();
	cookies.set('news_uid', id, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 365
	});
	return id;
}
