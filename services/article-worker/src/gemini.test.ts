import { expect, test } from 'bun:test';
import { buildEmbeddingInput, embedTextWithGemini, enrichArticleWithGemini } from './gemini';

const article = {
	title: 'Uus seadus',
	sourceName: 'Riigikogu',
	language: 'et',
	bodyText: 'x'.repeat(6000) + 'TRUNCATED'
};

function mockConfig(reply: () => Response) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetchImpl = (async (url, init) => {
		calls.push({ url: String(url), init: init! });
		return reply();
	}) as typeof fetch;
	const config = {
		apiKey: 'secret-key',
		model: 'test-model',
		embeddingModel: 'test-embedding',
		embeddingDimensions: 1536,
		fetchImpl
	};
	return { config, calls };
}

function generated(text: string) {
	return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
}

test('enrichment requests structured output and cleans multilingual keywords and entities', async () => {
	const { config, calls } = mockConfig(() =>
		generated(
			JSON.stringify({
				aiSummary: '  Riigikogu võttis vastu seaduse.  ',
				keywords: [' ÕIGUS ', 'õigus', '', null, ' Avalik   sektor ', 'Seadus'],
				entities: {
					organizations: [' Riigikogu ', 'riigikogu'],
					people: [' Mari  Maasikas', 'Mari Maasikas'],
					locations: [' Tallinn ', 'Tallinn', 1],
					laws: [' ', 'Uus seadus', 'Uus seadus']
				}
			})
		)
	);
	expect(await enrichArticleWithGemini(article, config)).toEqual({
		model: 'test-model',
		aiSummary: 'Riigikogu võttis vastu seaduse.',
		keywords: ['õigus', 'avalik sektor', 'seadus'],
		entities: {
			organizations: ['Riigikogu'],
			people: ['Mari Maasikas'],
			locations: ['Tallinn'],
			laws: ['Uus seadus']
		}
	});
	expect(calls[0].url).toBe(
		'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent'
	);
	const body = JSON.parse(String(calls[0].init.body));
	expect(body.generationConfig).toMatchObject({
		temperature: 0.2,
		responseMimeType: 'application/json',
		responseSchema: { required: ['aiSummary', 'keywords', 'entities'] }
	});
	expect(body.contents[0].parts[0].text).toContain('x'.repeat(6000));
	expect(body.contents[0].parts[0].text).not.toContain('TRUNCATED');
});

test('embedding uses header authentication, document title and unit-length vectors', async () => {
	const values = [3, 4, ...Array(1534).fill(0)];
	const { config, calls } = mockConfig(() => Response.json({ embedding: { values } }));
	const vector = await embedTextWithGemini(' Tere ', config, { title: ' Eesti ' });
	expect(vector.length).toBe(1536);
	expect(vector.slice(0, 2)).toEqual([0.6, 0.8]);
	expect(Math.hypot(...vector)).toBeCloseTo(1, 10);
	const { url, init } = calls[0];
	expect(url).toBe(
		'https://generativelanguage.googleapis.com/v1beta/models/test-embedding:embedContent'
	);
	expect(init.method).toBe('POST');
	expect(init.signal).toBeInstanceOf(AbortSignal);
	expect(new Headers(init.headers).get('x-goog-api-key')).toBe(config.apiKey);
	expect(JSON.parse(String(init.body))).toEqual({
		model: 'models/test-embedding',
		content: { parts: [{ text: 'Tere' }] },
		taskType: 'RETRIEVAL_DOCUMENT',
		title: 'Eesti',
		outputDimensionality: 1536
	});
});

for (const taskType of ['RETRIEVAL_QUERY', 'CLUSTERING'] as const) {
	test(taskType + ' omits document title', async () => {
		const { config, calls } = mockConfig(() => Response.json({ embedding: { values: [1] } }));
		await embedTextWithGemini(
			'query',
			{ ...config, embeddingDimensions: 1 },
			{ taskType, title: 'ignored' }
		);
		const body = JSON.parse(String(calls[0].init.body));
		expect(body.taskType).toBe(taskType);
		expect(body).not.toHaveProperty('title');
	});
}

test('retries 429 with Retry-After and succeeds on the second request', async () => {
	let attempt = 0;
	const { config, calls } = mockConfig(() =>
		++attempt === 1
			? new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
			: Response.json({ embedding: { values: [2] } })
	);
	expect(await embedTextWithGemini('text', { ...config, embeddingDimensions: 1 })).toEqual([1]);
	expect(calls).toHaveLength(2);
});

for (const status of [403, 503]) {
	test('HTTP ' + status + ' respects retry limits and hides server error details', async () => {
		const { config, calls } = mockConfig(
			() =>
				new Response('secret-key', {
					status,
					headers: { 'Retry-After': '0' }
				})
		);
		await expect(embedTextWithGemini('text', { ...config, maxRetries: 1 })).rejects.toThrow(
			new Error(`Gemini embedContent failed (HTTP ${status})`)
		);
		expect(calls).toHaveLength(status === 503 ? 2 : 1);
	});
}

test('rejects blank credentials before sending a request and masks transport errors', async () => {
	const { config, calls } = mockConfig(() => {
		throw new Error('secret-key');
	});
	await expect(enrichArticleWithGemini(article, { ...config, apiKey: ' ' })).rejects.toThrow(
		'Missing Gemini API key'
	);
	expect(calls).toHaveLength(0);
	await expect(enrichArticleWithGemini(article, config)).rejects.toThrow(
		new Error('Gemini request failed')
	);
});

test('rejects malformed, missing or incomplete enrichment data', async () => {
	for (const reply of [
		new Response('secret-key'),
		Response.json({}),
		generated('secret-key'),
		generated('{"aiSummary":"news","entities":{},"keywords":[]}')
	]) {
		const { config } = mockConfig(() => reply);
		await expect(enrichArticleWithGemini(article, config)).rejects.toThrow('Invalid Gemini');
	}
});

test('rejects missing, wrong-length, nonnumeric, infinite and zero embeddings', async () => {
	for (const values of [undefined, [1], [1, '2'], [0, 0], [1, null]]) {
		const { config } = mockConfig(() => Response.json({ embedding: { values } }));
		await expect(
			embedTextWithGemini('test', { ...config, embeddingDimensions: 2 })
		).rejects.toThrow('Invalid Gemini embedding');
	}
	const { config } = mockConfig(() => new Response('{"embedding":{"values":[1,1e999]}}'));
	await expect(embedTextWithGemini('test', { ...config, embeddingDimensions: 2 })).rejects.toThrow(
		'finite numbers'
	);
});

test('embedding input prefers the AI summary and falls back to the original summary', () => {
	const input = {
		title: ' Title ',
		summary: 'Lead',
		keywords: ['News', 'news'],
		sourceName: ' Source '
	};
	expect(buildEmbeddingInput({ ...input, aiSummary: ' New summary ' })).toBe(
		'Title\nNew summary\nnews\nSource'
	);
	expect(buildEmbeddingInput({ ...input, aiSummary: ' ' })).toBe('Title\nLead\nnews\nSource');
	expect(buildEmbeddingInput({ title: 'Title' })).toBe('Title');
});
