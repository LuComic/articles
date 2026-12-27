/**
 * Lightweight, XSS-safe Markdown-to-HTML renderer for extracted article bodies.
 * Escapes raw HTML before converting Markdown syntax to semantic HTML.
 */

export function renderArticleMarkdown(
	markdown: string,
	articleTitle?: string | null,
	articleLead?: string | null
): string {
	const normalized = collapseMultilineLinks(markdown.replace(/\r\n?/g, '\n').trim());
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
		const imageLine = parseStandaloneImage(trimmed);
		if (imageLine) {
			const alt = escapeHtml(imageLine.alt);
			const src = sanitizeUrl(imageLine.url);
			const caption = imageLine.title
				? `<figcaption>${escapeHtml(imageLine.title)}</figcaption>`
				: '';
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
					parseStandaloneImage(current) !== null)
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
		const renderedParagraph = renderInline(paragraphText).trim();
		if (renderedParagraph) {
			blocks.push(`<p>${renderedParagraph}</p>`);
		}
	}

	return blocks.join('\n');
}

interface ParsedDestination {
	url: string;
	title?: string;
	endIndex: number;
}

function parseDestination(input: string, openParenIndex: number): ParsedDestination | null {
	if (input[openParenIndex] !== '(') return null;
	let i = openParenIndex + 1;
	while (i < input.length && /\s/.test(input[i])) i += 1;
	if (i >= input.length) return null;

	let url: string;
	if (input[i] === '<') {
		i += 1;
		const start = i;
		while (i < input.length && input[i] !== '>' && input[i] !== '\n') i += 1;
		if (i >= input.length || input[i] !== '>') return null;
		url = input.slice(start, i).trim();
		i += 1;
	} else {
		const start = i;
		let parenDepth = 0;
		while (i < input.length) {
			const ch = input[i];
			if (ch === '\\' && i + 1 < input.length) {
				i += 2;
				continue;
			}
			if (/\s/.test(ch)) break;
			if (ch === '(') {
				parenDepth += 1;
			} else if (ch === ')') {
				if (parenDepth === 0) break;
				parenDepth -= 1;
			}
			i += 1;
		}
		url = input.slice(start, i);
	}

	if (!url) return null;

	while (i < input.length && /\s/.test(input[i])) i += 1;

	let title: string | undefined;
	if (i < input.length && (input[i] === '"' || input[i] === "'")) {
		const quote = input[i];
		i += 1;
		let buf = '';
		while (i < input.length && input[i] !== quote) {
			if (input[i] === '\\' && i + 1 < input.length) {
				buf += input[i + 1];
				i += 2;
				continue;
			}
			buf += input[i];
			i += 1;
		}
		if (i >= input.length || input[i] !== quote) return null;
		title = buf;
		i += 1;
		while (i < input.length && /\s/.test(input[i])) i += 1;
	}

	if (i >= input.length || input[i] !== ')') return null;
	return { url, title, endIndex: i + 1 };
}

function findMatchingBracket(input: string, openBracketIndex: number): number {
	let depth = 0;
	for (let i = openBracketIndex; i < input.length; i += 1) {
		const ch = input[i];
		if (ch === '\\' && i + 1 < input.length) {
			i += 1;
			continue;
		}
		if (ch === '[') depth += 1;
		else if (ch === ']') {
			depth -= 1;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function parseStandaloneImage(
	line: string
): { alt: string; url: string; title?: string } | null {
	if (!line.startsWith('![')) return null;
	const closeBracket = findMatchingBracket(line, 1);
	if (closeBracket < 0 || line[closeBracket + 1] !== '(') return null;
	const dest = parseDestination(line, closeBracket + 1);
	if (!dest || dest.endIndex !== line.length) return null;
	return { alt: line.slice(2, closeBracket), url: dest.url, title: dest.title };
}

function replaceMarkdownLinksAndImages(
	input: string,
	stash: (html: string) => string
): string {
	let out = '';
	let i = 0;

	while (i < input.length) {
		const isImage = input[i] === '!' && input[i + 1] === '[';
		const isLink = input[i] === '[';

		if (isImage || isLink) {
			const openBracket = isImage ? i + 1 : i;
			const closeBracket = findMatchingBracket(input, openBracket);
			if (closeBracket >= 0 && input[closeBracket + 1] === '(') {
				const dest = parseDestination(input, closeBracket + 1);
				if (dest) {
					const innerRaw = input.slice(openBracket + 1, closeBracket);
					const safeUrl = sanitizeUrl(dest.url);

					if (isImage) {
						if (safeUrl) {
							const alt = escapeHtml(innerRaw);
							const titleAttr = dest.title ? ` title="${escapeHtml(dest.title)}"` : '';
							out += stash(`<img src="${safeUrl}" alt="${alt}"${titleAttr} loading="lazy" />`);
						}
						i = dest.endIndex;
						continue;
					}

					// Link (may wrap an image like [![alt](img "title")](href) or be empty [](url))
					const renderedLabel = renderInline(innerRaw).trim();
					if (!renderedLabel) {
						i = dest.endIndex;
						continue;
					}
					if (!safeUrl) {
						out += stash(renderedLabel);
					} else {
						const titleAttr = dest.title ? ` title="${escapeHtml(dest.title)}"` : '';
						out += stash(
							`<a href="${safeUrl}"${titleAttr} target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`
						);
					}
					i = dest.endIndex;
					continue;
				}
			}
		}

		out += input[i];
		i += 1;
	}

	return out;
}

function renderInline(text: string): string {
	const tokens: string[] = [];
	const stash = (html: string): string => {
		const id = tokens.length;
		tokens.push(html);
		return `@@MDTOKEN_${id}@@`;
	};

	// Inline code first so formatting inside backticks is untouched
	let result = text.replace(/`([^`]+)`/g, (_, code: string) =>
		stash(`<code>${escapeHtml(code)}</code>`)
	);

	// Images and links (including nested linked images, titles with parens, and empty links)
	result = replaceMarkdownLinksAndImages(result, stash);

	// Escape remaining raw text after stashing validated HTML tokens
	result = escapeHtml(result);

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

function collapseMultilineLinks(input: string): string {
	let out = '';
	let i = 0;

	while (i < input.length) {
		if (input[i] === '[' && (i === 0 || input[i - 1] !== '!')) {
			const closeBracket = findMatchingBracket(input, i);
			if (closeBracket >= 0 && input[closeBracket + 1] === '(') {
				const dest = parseDestination(input, closeBracket + 1);
				if (dest) {
					const rawLabel = input.slice(i + 1, closeBracket);
					if (rawLabel.includes('\n')) {
						const collapsed = rawLabel.replace(/\s*\n+\s*/g, ' ').trim();
						out += `[${collapsed}]${input.slice(closeBracket + 1, dest.endIndex)}`;
						i = dest.endIndex;
						continue;
					}
				}
			}
		}
		out += input[i];
		i += 1;
	}

	return out;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
