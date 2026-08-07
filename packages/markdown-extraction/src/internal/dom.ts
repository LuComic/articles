/// <reference path="../vendor.d.ts" />

import { JSDOM } from "jsdom";
import TurndownService from "turndown";
import turndownPluginGfm from "turndown-plugin-gfm";
import {
  absoluteUrl,
  cleanText,
  cssEscape,
  normalizeMarkdown,
  paragraphText,
  startsWithHeading,
  uniqueStrings,
} from "./utils.js";

export function parseDocument(html: string, url: string): Document {
  return new JSDOM(html, { url }).window.document;
}

export function composeBodyMarkdown(
  title: string | null,
  lead: string | null,
  bodyHtml: string | null,
  bodyText: string,
  baseUrl: string,
): string {
  const contentMarkdown = normalizeMarkdown(
    bodyHtml ? htmlToMarkdown(bodyHtml, baseUrl) : bodyText,
  );
  const parts: string[] = [];
  if (title && !startsWithHeading(contentMarkdown, title)) {
    parts.push(`# ${title}`);
  }
  if (lead && !contentMarkdown.toLowerCase().includes(lead.toLowerCase())) {
    parts.push(`**${lead}**`);
  }
  if (contentMarkdown) {
    parts.push(contentMarkdown);
  }
  return normalizeMarkdown(parts.join("\n\n"));
}

export function htmlToMarkdown(html: string, baseUrl: string): string {
  const document = parseDocument(html, baseUrl);
  absolutizeMedia(document, baseUrl);
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  turndown.use(turndownPluginGfm.gfm);
  turndown.remove(["script", "style", "noscript"]);
  return normalizeMarkdown(turndown.turndown(document.body || document));
}

export function htmlToPlainText(html: string, baseUrl: string): string {
  if (!html) {
    return "";
  }
  const document = parseDocument(html, baseUrl);
  return textOfElement(document.body);
}

export function textFromNodes(nodes: Element[]): string {
  return nodes
    .map((node) => textOfElement(node))
    .filter(Boolean)
    .join("\n\n");
}

export function htmlFromNodes(nodes: Element[]): string {
  return nodes
    .map((node) => node.innerHTML)
    .filter(Boolean)
    .join("\n");
}

export function textOf(node: Element | null): string | null {
  const text = cleanText(node?.textContent);
  return text || null;
}

export function textOfElement(node: Element | null): string {
  if (!node) {
    return "";
  }
  const chunks: string[] = [];
  const walk = (current: Node) => {
    if (current.nodeType === current.TEXT_NODE) {
      chunks.push(current.textContent || "");
      return;
    }
    if (current.nodeType !== current.ELEMENT_NODE) {
      return;
    }
    const element = current as Element;
    const tag = element.tagName.toLowerCase();
    if (["script", "style", "noscript", "svg"].includes(tag)) {
      return;
    }
    if (tag === "br") {
      chunks.push("\n");
      return;
    }
    if (tag === "li") {
      chunks.push("\n- ");
    }
    for (const child of Array.from(element.childNodes)) {
      walk(child);
    }
    if (isBlockTag(tag)) {
      chunks.push("\n\n");
    }
  };
  walk(node);
  return paragraphText(chunks.join(""));
}

export function selectAll(document: Document, selector: string): Element[] {
  return Array.from(document.querySelectorAll(selector));
}

export function innerHtml(node: Element | null): string {
  return node?.innerHTML || "";
}

export function attr(node: Element | null, name: string): string | null {
  return node?.getAttribute(name) || null;
}

export function metaContent(
  document: Document,
  ...names: string[]
): string | null {
  for (const name of names) {
    const node =
      document.querySelector(`meta[property="${cssEscape(name)}"]`) ||
      document.querySelector(`meta[name="${cssEscape(name)}"]`) ||
      document.querySelector(`meta[itemprop="${cssEscape(name)}"]`);
    const content = node?.getAttribute("content");
    if (content) {
      return cleanText(content);
    }
  }
  return null;
}

export function mediaFromHtml(
  html: string,
  baseUrl: string,
): { images: string[]; links: string[] } {
  return mediaFromDocument(
    parseDocument(html, baseUrl),
    baseUrl,
    "img[src]",
    "a[href]",
  );
}

export function mediaFromDocument(
  document: Document,
  baseUrl: string,
  imageSelector: string,
  linkSelector: string,
): { images: string[]; links: string[] } {
  const images = selectAll(document, imageSelector)
    .map((node) => absoluteUrl(node.getAttribute("src"), baseUrl))
    .filter((url): url is string => Boolean(url));
  const links = selectAll(document, linkSelector)
    .map((node) => absoluteUrl(node.getAttribute("href"), baseUrl))
    .filter((url): url is string => Boolean(url));
  return { images: uniqueStrings(images), links: uniqueStrings(links) };
}

export function metadataFromHtml(
  html: string,
  baseUrl: string,
): {
  publishedAt: string | null;
  modifiedAt: string | null;
  images: string[];
} {
  const document = parseDocument(html, baseUrl);
  const structured = structuredMetadata(document, baseUrl);
  const publishedAt =
    metaContent(
      document,
      "article:published_time",
      "og:published_time",
      "datePublished",
      "date",
      "date.created",
      "publish-date",
      "published_time",
      "parsely-pub-date",
    ) ||
    attr(
      document.querySelector(
        'time[itemprop="datePublished"][datetime], article time[datetime], main time[datetime], time[datetime]',
      ),
      "datetime",
    ) ||
    structured.publishedAt ||
    visiblePublishedAt(document);
  const modifiedAt =
    metaContent(
      document,
      "article:modified_time",
      "og:modified_time",
      "dateModified",
      "last-modified",
    ) || structured.modifiedAt;
  const socialImages = selectAll(
    document,
    'meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"], link[rel="image_src"]',
  )
    .map((node) =>
      absoluteUrl(
        node.getAttribute("content") || node.getAttribute("href"),
        baseUrl,
      ),
    )
    .filter((url): url is string => Boolean(url));
  const documentImages = selectAll(
    document,
    "article img, main img, article source, main source",
  )
    .map((node) => imageUrl(node, baseUrl))
    .filter((url): url is string => Boolean(url));
  return {
    publishedAt,
    modifiedAt,
    images: uniqueStrings([
      ...socialImages,
      ...structured.images,
      ...documentImages,
    ]),
  };
}

function visiblePublishedAt(document: Document): string | null {
  const selectors = [
    ".card-text.vp-date",
    ".node__details__meta strong",
    ".news-detail__date",
    ".the_title small",
    ".date-tags",
    "article .post-date",
    "article .article-date",
    "article .published",
    "article > p:first-child",
  ];
  const datePattern = new RegExp(
    [
      "\\b\\d{1,2}[./-]\\d{1,2}[./-]20\\d{2}\\b",
      "\\b\\d{1,2}\\.?\\s+(?:jaanuar|veebruar|märts|aprill|mai|juuni|juuli|august|september|oktoober|november|detsember|january|february|march|april|may|june|july|august|september|october|november|december)\\w*\\s+20\\d{2}(?:,\\s*\\d{1,2}[.:]\\d{2})?\\b",
    ].join("|"),
    "i",
  );
  for (const selector of selectors) {
    for (const node of selectAll(document, selector)) {
      const text = cleanText(node.textContent);
      if (text.length > 160) continue;
      const match = datePattern.exec(text);
      if (match) return match[0];
    }
  }
  return null;
}

function structuredMetadata(
  document: Document,
  baseUrl: string,
): {
  publishedAt: string | null;
  modifiedAt: string | null;
  images: string[];
} {
  const published: string[] = [];
  const modified: string[] = [];
  const images: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    collectText(record.datePublished, published);
    collectText(record.dateCreated, published);
    collectText(record.dateModified, modified);
    collectImages(record.image, images, baseUrl);
    collectImages(record.thumbnailUrl, images, baseUrl);
    Object.values(record).forEach(visit);
  };
  for (const script of selectAll(document, 'script[type="application/ld+json"]')) {
    try {
      visit(JSON.parse(script.textContent || ""));
    } catch {
      // Invalid JSON-LD should not prevent article extraction.
    }
  }
  return {
    publishedAt: published[0] || null,
    modifiedAt: modified[0] || null,
    images: uniqueStrings(images),
  };
}

function collectText(value: unknown, output: string[]): void {
  if (typeof value === "string" && cleanText(value)) {
    output.push(cleanText(value));
  }
}

function collectImages(value: unknown, output: string[], baseUrl: string): void {
  if (typeof value === "string") {
    const url = absoluteUrl(value, baseUrl);
    if (url) output.push(url);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectImages(item, output, baseUrl));
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  collectImages(record.url || record.contentUrl || record.thumbnailUrl, output, baseUrl);
}

function imageUrl(node: Element, baseUrl: string): string | null {
  const direct =
    node.getAttribute("src") ||
    node.getAttribute("data-src") ||
    node.getAttribute("data-original") ||
    node.getAttribute("data-lazy-src");
  if (direct) return absoluteUrl(direct, baseUrl);
  const srcset = node.getAttribute("srcset") || node.getAttribute("data-srcset");
  const candidate = srcset?.split(",")[0]?.trim().split(/\s+/)[0];
  return absoluteUrl(candidate, baseUrl);
}

function absolutizeMedia(document: Document, baseUrl: string): void {
  for (const node of selectAll(document, "a[href]")) {
    const href = absoluteUrl(node.getAttribute("href"), baseUrl);
    if (href) {
      node.setAttribute("href", href);
    }
  }
  for (const node of selectAll(document, "img[src]")) {
    const src = absoluteUrl(node.getAttribute("src"), baseUrl);
    if (src) {
      node.setAttribute("src", src);
    }
  }
}

function isBlockTag(tag: string): boolean {
  return [
    "article",
    "aside",
    "blockquote",
    "div",
    "figcaption",
    "figure",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "li",
    "main",
    "p",
    "section",
    "table",
    "ul",
    "ol",
  ].includes(tag);
}
