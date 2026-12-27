/// <reference path="../vendor.d.ts" />

import { JSDOM, VirtualConsole } from "jsdom";
import TurndownService from "turndown";
import * as turndownPluginGfm from "turndown-plugin-gfm";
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
  const virtualConsole = new VirtualConsole().forwardTo(console, {
    jsdomErrors: "none",
  });
  virtualConsole.on("jsdomError", (error) => {
    const type = "type" in error ? error.type : undefined;
    if (type === "css-parsing" || error.message === "Could not parse CSS stylesheet") return;
    console.error(
      type === "unhandled-exception" && error.cause instanceof Error
        ? error.cause.stack
        : error.message,
    );
  });
  return new JSDOM(html, { url, virtualConsole }).window.document;
}

export const RELATED_CONTENT = [
  "aside",
  ".related-content",
  ".related",
  ".related-articles",
  ".related-news",
  ".related-posts",
  ".field--name-field-related-news",
  ".field--name-field-related-articles",
].join(",");

const NON_CONTENT = [
  "script",
  "style",
  "noscript",
  "nav",
  "form",
  "iframe[src*='share']",
  "[role=navigation]",
  ".breadcrumb",
  ".breadcrumbs",
  ".pager",
  ".pagination",
  ".share",
  ".share-button",
  ".share-buttons",
  ".share-links",
  ".social-share",
  ".social-sharing",
  ".sharing",
  ".addtoany_list",
  ".a2a_kit",
  ".print",
  ".print-button",
  ".print-link",
  ".print-controls",
  ".btn-print",
  RELATED_CONTENT,
  ".entry-footer",
  ".post-navigation",
  ".comments",
  ".cookie-banner",
  "button[onclick*='print']",
  "a[onclick*='print']",
].join(",");

export function cleanBody(body: HTMLElement, baseUrl: string): HTMLElement {
  const copy = body.cloneNode(true) as HTMLElement;
  for (const widget of copy.querySelectorAll(NON_CONTENT)) {
    widget.remove();
  }
  // An empty layout table has no heading row for Turndown's GFM plugin.
  for (const table of copy.querySelectorAll("table")) {
    if (!table.rows.length) table.replaceWith(...table.childNodes);
  }
  absolutizeMedia(copy, baseUrl);
  return copy;
}

export function composeBodyMarkdown(
  title: string | null,
  lead: string | null,
  body: HTMLElement,
  bodyText: string,
): string {
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  const gfmPlugin =
    turndownPluginGfm.gfm ??
    (
      turndownPluginGfm as unknown as {
        default?: { gfm?: typeof turndownPluginGfm.gfm };
      }
    ).default?.gfm;
  if (gfmPlugin) {
    turndown.use(gfmPlugin);
  }
  turndown.addRule("accordionHeading", {
    filter: (node) =>
      node.nodeName === "SUMMARY" ||
      (node.nodeName === "BUTTON" && node.hasAttribute("aria-expanded")),
    replacement: (content) => `\n\n**${content.trim()}**\n\n`,
  });
  const contentMarkdown = normalizeMarkdown(turndown.turndown(body));
  const parts: string[] = [];
  if (title && !startsWithHeading(contentMarkdown, title)) {
    parts.push(`# ${title}`);
  }
  if (lead && !cleanText(bodyText).toLowerCase().includes(lead.toLowerCase())) {
    parts.push(`**${lead}**`);
  }
  if (contentMarkdown) {
    parts.push(contentMarkdown);
  }
  return normalizeMarkdown(parts.join("\n\n"));
}

export function textOf(node: Element | null): string | null {
  return cleanText(node?.textContent) || null;
}

const BLOCK_TAGS = new Set([
  "article",
  "aside",
  "blockquote",
  "caption",
  "details",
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
  "summary",
  "table",
  "tr",
  "ul",
  "ol",
]);

export function textOfElement(node: Element): string {
  const chunks: string[] = [];
  const walk = (current: Node) => {
    if (current.nodeType === current.TEXT_NODE) {
      chunks.push(current.textContent || "");
      return;
    }
    if (current.nodeType !== current.ELEMENT_NODE) return;
    const tag = (current as Element).tagName.toLowerCase();
    if (["script", "style", "noscript", "svg"].includes(tag)) return;
    if (tag === "br" || BLOCK_TAGS.has(tag)) chunks.push("\n");
    if (tag === "li") chunks.push("- ");
    for (const child of current.childNodes) walk(child);
    if (tag === "th" || tag === "td") chunks.push(" ");
    if (BLOCK_TAGS.has(tag)) chunks.push("\n");
  };
  walk(node);
  return paragraphText(chunks.join(""));
}

export function metaContent(
  document: Document,
  ...names: string[]
): string | null {
  for (const name of names) {
    const key = cssEscape(name);
    const node = document.querySelector(
      `meta[property="${key}"], meta[name="${key}"], meta[itemprop="${key}"]`,
    );
    const value = cleanText(node?.getAttribute("content"));
    if (value) return value;
  }
  return null;
}

export function bodyMedia(body: HTMLElement) {
  const anchors = Array.from(body.querySelectorAll("a[href]"));
  const linkedChars = anchors.reduce(
    (n, node) => n + cleanText(node.textContent).length,
    0,
  );
  return {
    images: uniqueStrings(
      Array.from(body.querySelectorAll("img[src]"), (img) =>
        img.getAttribute("src")!,
      ),
    ),
    links: uniqueStrings(anchors.map((a) => a.getAttribute("href")!)),
    linkDensity: linkedChars / Math.max(1, cleanText(body.textContent).length),
  };
}

function imageUrl(node: Element, baseUrl: string): string | null {
  const lazy = absoluteUrl(
    node.getAttribute("data-src") || node.getAttribute("data-lazy-src"),
    baseUrl,
  );
  if (lazy) return lazy;
  const srcset =
    node.getAttribute("data-srcset") || node.getAttribute("srcset");
  if (srcset) {
    let best: string | null = null;
    let size = 0;
    for (const source of srcset.split(",")) {
      const [path, descriptor] = source.trim().split(/\s+/);
      const url = absoluteUrl(path, baseUrl);
      const width = parseFloat(descriptor) || 1;
      if (url && width >= size) {
        best = url;
        size = width;
      }
    }
    if (best) return best;
  }
  return absoluteUrl(node.getAttribute("src"), baseUrl);
}

// Resolve lazy attributes before generic extractors or Turndown can strip them.
function absolutizeMedia(root: HTMLElement, baseUrl: string): void {
  for (const link of root.querySelectorAll("a[href]")) {
    const href = absoluteUrl(link.getAttribute("href"), baseUrl);
    if (href) link.setAttribute("href", href);
    else link.removeAttribute("href");
  }
  for (const picture of root.querySelectorAll("picture")) {
    for (const source of picture.querySelectorAll("source")) {
      const src = imageUrl(source, baseUrl);
      if (!src) continue;
      const image =
        picture.querySelector("img") ||
        picture.ownerDocument.createElement("img");
      image.setAttribute("src", src);
      if (!image.parentNode) picture.append(image);
      break;
    }
  }
  for (const image of root.querySelectorAll("img")) {
    const src = imageUrl(image, baseUrl);
    if (src) image.setAttribute("src", src);
    else image.removeAttribute("src");
  }
}
