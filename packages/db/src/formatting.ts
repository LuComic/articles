export function buildArticleSlug(title: string, url: string): string {
	const base = title
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64)
		.replace(/-+$/, '');

	const hash = shortHash(url);
	return base ? `${base}-${hash}` : `artikkel-${hash}`;
}

export function formatPublishedAt(value: string | null): string {
	if (!value) return 'Avaldamisaeg puudub';

	const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
	const date = new Date(dateOnly ? `${value.trim()}T12:00:00Z` : value);
	if (Number.isNaN(date.getTime())) return value;

	if (dateOnly) {
		return new Intl.DateTimeFormat('et-EE', {
			day: '2-digit',
			month: 'long',
			year: 'numeric'
		}).format(date);
	}

	return new Intl.DateTimeFormat('et-EE', {
		day: '2-digit',
		month: 'long',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	}).format(date);
}

export function isValidImageUrl(value: string): boolean {
	try {
		const url = new URL(value);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;

		const pathname = url.pathname.toLowerCase();
		if (pathname.endsWith('.svg') || pathname.endsWith('.ico')) return false;
		if (!pathname.includes('.')) return true;

		return /\.(avif|gif|jpe?g|png|webp)$/.test(pathname);
	} catch {
		return false;
	}
}

export function cleanText(value: string | null | undefined): string {
	if (!value) return '';
	return value
		.replace(/\u00ad/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function truncateText(value: string, maxLength: number): string {
	if (value.length <= maxLength) return value;
	return `${value.slice(0, maxLength - 3).trimEnd()}...`;
}

export function buildSummary(lead: string | null | undefined, bodyText: string): string {
	if (lead) return truncateText(cleanText(lead), 200);

	const firstParagraph = bodyText
		.split(/\n{2,}/)
		.map((part) => cleanText(part))
		.find((part) => part.length > 35);

	if (!firstParagraph) return 'Avalik teade, mille allikamaterjal on lugemiseks valmis.';
	return truncateText(firstParagraph, 195);
}

export function safeHostname(value: string): string {
	try {
		return new URL(value).hostname.replace(/^www\./, '');
	} catch {
		return 'allikas';
	}
}

export function estimateReadMinutes(bodyText: string): number {
	return Math.max(1, Math.ceil(bodyText.length / 900));
}

function shortHash(value: string): string {
	let hash = 2166136261;
	for (let i = 0; i < value.length; i += 1) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36).slice(0, 6);
}
