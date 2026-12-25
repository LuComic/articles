/**
 * Lightweight, XSS-safe Markdown-to-HTML renderer for extracted article bodies.
 * Escapes raw HTML before converting Markdown syntax to semantic HTML.
 */

export function renderArticleMarkdown(
	markdown: string,
	articleTitle?: string | null,
	articleLead?: string | null
): string {
	const normalized = markdown.replace(/\r\n?/g, '\n').trim();
	if (!normalized) return '';

	const lines = normalized.split('\n');
	const blocks: string[] = [];
	let index = 0;
	let skippedLeadingTitle = false;
	let skippedLeadingLead = false;

	while (index < lines.length) {
		const rawLine = lines[index];
		const trimmed = rawLine.trim();

		if (!trimmed) {
			index += 1;
			continue;
		}

		// Fenced code block
		if (/^```/.test(trimmed)) {
			const codeLines: string[] = [];
			index += 1;
			while (index < lines.length && !/^```/.test(lines[index].trim())) {
				codeLines.push(lines[index]);
				index += 1;
			}
			if (index < lines.length) index += 1;
			blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
			continue;
		}

		// Horizontal rule
		if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
			blocks.push('<hr />');
			index += 1;
			continue;
		}

		// ATX Heading
		const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
		if (headingMatch) {
			const rawLevel = headingMatch[1].length;
			const headingText = headingMatch[2].trim();

			// Skip a duplicate H1 at the very top if it matches the article title
			if (
				!skippedLeadingTitle &&
				blocks.length === 0 &&
				rawLevel === 1 &&
				articleTitle &&
				normalizeHeading(headingText) === normalizeHeading(articleTitle)
			) {
				skippedLeadingTitle = true;
				index += 1;
				continue;
			}

			// Demote H1 -> H2 inside article body since the page already has an H1
			const level = Math.min(Math.max(rawLevel === 1 ? 2 : rawLevel, 2), 6);
			blocks.push(`<h${level}>${renderInline(headingText)}</h${level}>`);
			index += 1;
			continue;
		}

		// Blockquote
		if (trimmed.startsWith('>')) {
			const quoteLines: string[] = [];
			while (index < lines.length && lines[index].trim().startsWith('>')) {
				quoteLines.push(lines[index].trim().replace(/^>\s?/, ''));
				index += 1;
			}
			const inner = quoteLines
				.join('\n')
				.split(/\n{2,}/)
				.map((part) => part.trim())
				.filter(Boolean)
				.map((part) => `<p>${renderInline(part.replace(/\n/g, ' '))}</p>`)
				.join('');
			blocks.push(`<blockquote>${inner}</blockquote>`);
			continue;
		}

		// Markdown table (header + separator row)
		if (
			trimmed.includes('|') &&
			index + 1 < lines.length &&
			/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[index + 1])
		) {
			const headerCells = splitTableRow(trimmed);
			index += 2;
			const bodyRows: string[][] = [];
			while (index < lines.length && lines[index].trim().includes('|')) {
				bodyRows.push(splitTableRow(lines[index].trim()));
				index += 1;
			}

			const thead = `<thead><tr>${headerCells.map((cell) => `<th>${renderInline(cell)}</th>`).join('')}</tr></thead>`;
			const tbody =
				bodyRows.length > 0
					? `<tbody>${bodyRows
							.map(
								(row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`
							)
							.join('')}</tbody>`
					: '';
			blocks.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
			continue;
		}

		// Unordered list
		if (/^[-*+]\s+/.test(trimmed)) {
			const items: string[] = [];
			while (index < lines.length && /^[-*+]\s+/.test(lines[index].trim())) {
				items.push(lines[index].trim().replace(/^[-*+]\s+/, ''));
				index += 1;
			}
			blocks.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
			continue;
		}

		// Ordered list
		if (/^\d+[.)]\s+/.test(trimmed)) {
			const items: string[] = [];
			while (index < lines.length && /^\d+[.)]\s+/.test(lines[index].trim())) {
				items.push(lines[index].trim().replace(/^\d+[.)]\s+/, ''));
				index += 1;
			}
			blocks.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ol>`);
			continue;
		}

		// Standalone image line
		const imageLine = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
		if (imageLine) {
			const alt = escapeHtml(imageLine[1]);
			const src = sanitizeUrl(imageLine[2]);
			const caption = imageLine[3] ? `<figcaption>${escapeHtml(imageLine[3])}</figcaption>` : '';
			if (src) {
				blocks.push(`<figure><img src="${src}" alt="${alt}" loading="lazy" />${caption}</figure>`);
			}
			index += 1;
			continue;
		}

		// Paragraph: collect until blank line or next block opener
		const paragraphLines: string[] = [];
		while (index < lines.length) {
			const current = lines[index].trim();
			if (!current) break;
			if (
				paragraphLines.length > 0 &&
				(/^(#{1,6}\s+|```|>|[-*+]\s+|\d+[.)]\s+|(-{3,}|\*{3,}|_{3,})$)/.test(current) ||
					/^!\[[^\]]*\]\([^)]+\)$/.test(current))
			) {
				break;
			}
			paragraphLines.push(current);
			index += 1;
		}

		const paragraphText = paragraphLines.join(' ');
		if (
			!skippedLeadingLead &&
			blocks.length === 0 &&
			articleLead &&
			normalizeComparisonText(paragraphText) === normalizeComparisonText(articleLead)
		) {
			skippedLeadingLead = true;
			continue;
		}
		blocks.push(`<p>${renderInline(paragraphText)}</p>`);
	}

	return blocks.join('\n');
}

function renderInline(text: string): string {
	const tokens: string[] = [];
	const stash = (html: string): string => {
		const id = tokens.length;
		tokens.push(html);
		return `@@MDTOKEN_${id}@@`;
	};

	let result = escapeHtml(text);

	// Inline code first so formatting inside backticks is untouched
	result = result.replace(/`([^`]+)`/g, (_, code: string) => stash(`<code>${code}</code>`));

	// Inline images
	result = result.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, rawUrl: string) => {
		const safe = sanitizeUrl(unescapeHtml(rawUrl));
		if (!safe) return '';
		return stash(`<img src="${safe}" alt="${alt}" loading="lazy" />`);
	});

	// Links
	result = result.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, rawUrl: string) => {
		const safe = sanitizeUrl(unescapeHtml(rawUrl));
		if (!safe) return label;
		return stash(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`);
	});

	// Bold + italic
	result = result.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
	result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
	result = result.replace(/__([^_]+)__/g, '<strong>$1</strong>');
	result = result.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>');
	result = result.replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>');

	// Restore stashed tokens
	result = result.replace(/@@MDTOKEN_(\d+)@@/g, (_, id: string) => tokens[Number(id)] ?? '');

	return result;
}

function splitTableRow(line: string): string[] {
	return line
		.replace(/^\|/, '')
		.replace(/\|$/, '')
		.split('|')
		.map((cell) => cell.trim());
}

function normalizeHeading(value: string): string {
	return value.replace(/\s+/g, ' ').trim().toLocaleLowerCase('et-EE');
}

function normalizeComparisonText(value: string): string {
	return value
		.replace(/^\*{1,3}|\*{1,3}$/g, '')
		.replace(/^_{1,2}|_{1,2}$/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLocaleLowerCase('et-EE');
}

function sanitizeUrl(value: string): string | null {
	try {
		const parsed = new URL(value);
		if (
			parsed.protocol === 'http:' ||
			parsed.protocol === 'https:' ||
			parsed.protocol === 'mailto:'
		) {
			return escapeHtml(parsed.toString());
		}
		return null;
	} catch {
		return null;
	}
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function unescapeHtml(value: string): string {
	return value
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'");
}
