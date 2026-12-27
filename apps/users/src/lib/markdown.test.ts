import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { renderArticleMarkdown } from './markdown.js';

describe('renderArticleMarkdown', () => {
	test('renders consecutive linked gallery images with parenthesized titles cleanly', () => {
		const md =
			'[![](https://files.tallinn.ee/thumb1.jpg?itok=abc "Foto (7).jpg")](https://files.tallinn.ee/full1.jpg)' +
			'[![](https://files.tallinn.ee/thumb2.jpg?itok=def "Foto (4).jpg")](https://files.tallinn.ee/full2.jpg)';

		const html = renderArticleMarkdown(md);
		assert.ok(!html.includes('[![]('));
		assert.ok(!html.includes(']('));
		assert.ok(html.includes('<a href="https://files.tallinn.ee/full1.jpg"'));
		assert.ok(
			html.includes(
				'<img src="https://files.tallinn.ee/thumb1.jpg?itok=abc" alt="" title="Foto (7).jpg" loading="lazy" />'
			)
		);
		assert.ok(html.includes('<a href="https://files.tallinn.ee/full2.jpg"'));
		assert.ok(
			html.includes(
				'<img src="https://files.tallinn.ee/thumb2.jpg?itok=def" alt="" title="Foto (4).jpg" loading="lazy" />'
			)
		);
	});

	test('renders inline images with titles without leaking markdown syntax', () => {
		const md = 'Intro ![Ore Energy](https://media.voog.com/ore%20energy.jpg "Ore Energy") outro.';
		const html = renderArticleMarkdown(md);
		assert.ok(!html.includes('!['));
		assert.ok(
			html.includes(
				'<img src="https://media.voog.com/ore%20energy.jpg" alt="Ore Energy" title="Ore Energy" loading="lazy" />'
			)
		);
	});

	test('strips empty-label links and skips empty paragraphs', () => {
		const md = '[](https://bolt.eu/et-ee/support/articles/360007216280/)\n\nReal paragraph.';
		const html = renderArticleMarkdown(md);
		assert.equal(html, '<p>Real paragraph.</p>');
	});

	test('collapses multiline card links spanning blank lines', () => {
		const md = '[\n\nBolt for Good\n\n3. dets 2026\n\n](https://bolt.eu/et-ee/blog/bolt-for-good/)';
		const html = renderArticleMarkdown(md);
		assert.ok(!html.includes(']('));
		assert.ok(
			html.includes(
				'<a href="https://bolt.eu/et-ee/blog/bolt-for-good/" target="_blank" rel="noopener noreferrer">Bolt for Good 3. dets 2026</a>'
			)
		);
	});

	test('handles parentheses inside URLs and preserves XSS escaping', () => {
		const md =
			'See [spec](https://example.com/file_(1).pdf "Doc (1)") and <script>alert(1)</script> and [bad](javascript:alert(1)).';
		const html = renderArticleMarkdown(md);
		assert.ok(
			html.includes(
				'<a href="https://example.com/file_(1).pdf" title="Doc (1)" target="_blank" rel="noopener noreferrer">spec</a>'
			)
		);
		assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
		assert.ok(!html.includes('javascript:'));
		assert.ok(html.includes('and bad.'));
	});

	test('renders standalone image with parenthesized title as figure with figcaption', () => {
		const md = '![Caption alt](https://example.com/img.jpg "Photo (2).jpg")';
		const html = renderArticleMarkdown(md);
		assert.equal(
			html,
			'<figure><img src="https://example.com/img.jpg" alt="Caption alt" loading="lazy" /><figcaption>Photo (2).jpg</figcaption></figure>'
		);
	});
});
