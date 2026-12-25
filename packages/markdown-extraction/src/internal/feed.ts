import { XMLBuilder, XMLParser } from "fast-xml-parser";
import type { FeedEntry, ToMarkdownOptions, UrlRow } from "../types.js";
import { cleanBody, parseDocument, textOfElement } from "./dom.js";
import { fetchUrl } from "./fetch.js";
import type { Candidate } from "./types.js";
import {
  absoluteUrl,
  asArray,
  canonicalMatchUrl,
  cleanText,
  objectValue,
  textValue,
  uniqueStrings,
} from "./utils.js";

const xhtmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  cdataPropName: "#cdata",
  textNodeName: "#text",
});

export function feedUrlsForRow(row: UrlRow): string[] {
  const urls: string[] = [];
  if (Array.isArray(row.feed_urls)) {
    for (const candidate of row.feed_urls) {
      const cleaned = cleanText(candidate);
      if (cleaned) urls.push(cleaned);
    }
  }
  const routeUrl = cleanText(row.route_url);
  if (
    routeUrl &&
    (row.route_type === "rss" ||
      row.route_type === "atom" ||
      /(rss|feed|atom)/i.test(routeUrl))
  ) {
    urls.push(routeUrl);
  }
  return uniqueStrings(urls);
}

export function isFeedBacked(row: UrlRow): boolean {
  return feedUrlsForRow(row).length > 0;
}

export async function feedExtract(
  row: UrlRow,
  options: ToMarkdownOptions,
): Promise<Candidate> {
  const feedUrls = feedUrlsForRow(row);
  if (!feedUrls.length) {
    throw new Error("No feed route_url found for URL row");
  }
  const target = canonicalMatchUrl(row.url);
  let lastError: unknown;
  for (const feedUrl of feedUrls) {
    try {
      let pending = options.feedCache?.get(feedUrl);
      if (!pending) {
        pending = fetchUrl(feedUrl, options).then((fetched) =>
          feedEntries(fetched.text, fetched.finalUrl),
        );
        options.feedCache?.set(feedUrl, pending);
      }
      const entries = await pending;
      const entry = entries.find(
        (candidate) => canonicalMatchUrl(candidate.url) === target,
      );
      if (!entry) continue;
      const body = cleanBody(
        parseDocument(entry.bodyHtml, entry.feedUrl).body,
        entry.feedUrl,
      );
      const bodyText = textOfElement(body);
      return {
        title: entry.title,
        lead: entry.isFull ? null : bodyText.slice(0, 280),
        body,
        author: entry.author,
        publishedAt: entry.publishedAt,
        tags: entry.tags,
        extractionMethod: "feed_based_full_content",
        extractionConfidence:
          entry.isFull && bodyText.length > 800 ? "high" : "low",
        feedContentKind: entry.isFull ? "full" : "summary",
      };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
  throw new Error("No matching RSS/Atom entry found for article URL");
}

function localKey(obj: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (obj[name] !== undefined) return obj[name];
  }
  const lowered = new Set(names.map((n) => n.toLowerCase()));
  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith("@_")) continue;
    const local = key.includes(":") ? key.split(":").at(-1)! : key;
    if (lowered.has(local.toLowerCase())) return value;
  }
  return undefined;
}

function serializeContent(value: unknown): string {
  const plain = textValue(value);
  if (plain) return plain;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const obj = objectValue(value);
  const childEntries = Object.entries(obj).filter(
    ([key]) => !key.startsWith("@_"),
  );
  if (!childEntries.length) return "";
  try {
    return xhtmlBuilder.build(Object.fromEntries(childEntries));
  } catch {
    return "";
  }
}

function feedEntries(xmlText: string, feedUrl: string): FeedEntry[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    cdataPropName: "#cdata",
    textNodeName: "#text",
    trimValues: true,
  });
  const parsed = parser.parse(xmlText) as Record<string, unknown>;
  const rssNode = objectValue(localKey(parsed, "rss"));
  const channelNode = objectValue(localKey(rssNode, "channel"));
  const rdfNode = objectValue(localKey(parsed, "RDF"));
  const rssItems = asArray(
    localKey(channelNode, "item") || localKey(rdfNode, "item"),
  );
  const feedNode = objectValue(localKey(parsed, "feed"));
  const atomEntries = asArray(localKey(feedNode, "entry"));

  return [
    ...rssItems.map((item) => rssEntry(item, feedUrl)),
    ...atomEntries.map((entry) => atomEntry(entry, feedUrl)),
  ].filter((entry) => entry.url);
}

function rssEntry(value: unknown, feedUrl: string): FeedEntry {
  const item = objectValue(value);
  const content = serializeContent(
    item["content:encoded"] ?? localKey(item, "encoded"),
  );
  const summary = serializeContent(localKey(item, "description"));
  const bodyHtml = content || summary;
  return {
    url: absoluteUrl(textValue(localKey(item, "link")), feedUrl) || "",
    title: textValue(localKey(item, "title")),
    bodyHtml,
    isFull: Boolean(content && content.length >= summary.length),
    publishedAt: textValue(localKey(item, "pubDate", "date")) || null,
    author:
      textValue(item["dc:creator"]) ||
      textValue(localKey(item, "creator", "author")) ||
      null,
    tags: categoriesFrom(localKey(item, "category")),
    feedUrl,
  };
}

function atomEntry(value: unknown, feedUrl: string): FeedEntry {
  const entry = objectValue(value);
  const links = asArray(localKey(entry, "link"));
  const alternate = links.find((link) => {
    const obj = objectValue(link);
    return !obj["@_rel"] || obj["@_rel"] === "alternate";
  });
  const linkObject = objectValue(alternate || links[0]);
  const link =
    textValue(alternate || links[0]) || cleanText(linkObject["@_href"]);
  const content = serializeContent(localKey(entry, "content"));
  const summary = serializeContent(localKey(entry, "summary"));
  const bodyHtml = content || summary;
  const authorNode = localKey(entry, "author");
  return {
    url: absoluteUrl(link, feedUrl) || "",
    title: textValue(localKey(entry, "title")),
    bodyHtml,
    isFull: Boolean(content && content.length >= summary.length),
    publishedAt:
      textValue(localKey(entry, "published")) ||
      textValue(localKey(entry, "updated")) ||
      textValue(localKey(entry, "date")) ||
      null,
    author:
      textValue(localKey(objectValue(authorNode), "name")) ||
      textValue(authorNode) ||
      null,
    tags: categoriesFrom(localKey(entry, "category")),
    feedUrl,
  };
}

function categoriesFrom(value: unknown): string[] {
  return uniqueStrings(
    asArray(value)
      .map((entry) => {
        const obj = objectValue(entry);
        return textValue(entry) || cleanText(obj["@_term"]);
      })
      .filter((tag): tag is string => Boolean(tag)),
  );
}
