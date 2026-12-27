import { loadRootEnv, normalizeVector } from '@news/db';

export async function embedInterestQuery(text: string): Promise<number[] | null> {
	loadRootEnv();
	const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
	if (!key || !text.trim()) return null;
	const model = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
	const outputDimensionality = Number(process.env.GEMINI_EMBEDDING_DIM || '1536');
	try {
		const response = await fetch(
			`https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`,
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
				body: JSON.stringify({
					model: `models/${model}`,
					content: { parts: [{ text }] },
					taskType: 'RETRIEVAL_QUERY',
					outputDimensionality
				}),
				signal: AbortSignal.timeout(5000)
			}
		);
		if (!response.ok) return null;
		const values = (await response.json())?.embedding?.values;
		if (
			!Array.isArray(values) ||
			values.length !== outputDimensionality ||
			!values.every(Number.isFinite) ||
			!values.some(Boolean)
		)
			return null;
		return normalizeVector(values);
	} catch {
		return null;
	}
}
