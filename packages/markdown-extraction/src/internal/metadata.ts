import { metaContent, textOf } from "./dom.js";
import type { ArticleMetadata } from "./types.js";
import {
  absoluteUrl,
  asArray,
  cleanText,
  objectValue,
  uniqueStrings,
} from "./utils.js";

type JsonObject = Record<string, unknown>;

function articleSchema(document: Document): JsonObject {
  const nodes: JsonObject[] = [];
  for (const script of document.querySelectorAll(
    'script[type="application/ld+json" i]',
  )) {
    try {
      const data: unknown = JSON.parse(script.textContent || "");
      nodes.push(...asArray(data).map(objectValue));
    } catch {
      // A malformed script must not hide valid metadata in the next one.
      continue;
    }
  }
  const byId = new Map<string, JsonObject>();
  for (const node of nodes) {
    nodes.push(...asArray(node["@graph"]).map(objectValue));
    const id = stringValue(node["@id"]);
    if (id) byId.set(id, node);
  }
  const article =
    nodes.find((node) =>
      asArray(node["@type"]).some((type) =>
        /^(?:https?:\/\/schema\.org\/)?(?:NewsArticle|Article|ReportageNewsArticle|BlogPosting|PressRelease)$/i.test(
          String(type),
        ),
      ),
    ) ||
    nodes.find((node) =>
      asArray(node["@type"]).some((type) =>
        /^(?:https?:\/\/schema\.org\/)?(?:WebPage|ItemPage|CollectionPage)$/i.test(
          String(type),
        ),
      ),
    );
  const webPage = nodes.find((node) =>
    asArray(node["@type"]).some((type) =>
      /^(?:https?:\/\/schema\.org\/)?(?:WebPage|ItemPage)$/i.test(String(type)),
    ),
  );
  if (!article) return {};

  // WordPress and other CMSes often reference Person and ImageObject by @id.
  const resolve = (value: unknown) =>
    asArray(value).map((item) => {
      const obj = objectValue(item);
      const target = byId.get(stringValue(obj["@id"]));
      return target ? { ...target, ...obj } : item;
    });
  const isWebPageOnly =
    !asArray(article["@type"]).some((type) =>
      /^(?:https?:\/\/schema\.org\/)?(?:NewsArticle|Article|ReportageNewsArticle|BlogPosting|PressRelease)$/i.test(
        String(type),
      ),
    );
  return {
    ...article,
    name: isWebPageOnly ? undefined : article.name,
    datePublished: article.datePublished ?? webPage?.datePublished,
    dateModified: article.dateModified ?? webPage?.dateModified,
    author: resolve(article.author),
    image: resolve(article.image),
  };
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? cleanText(value) : "";
}

function names(value: unknown): string[] {
  return asArray(value)
    .map((item) => stringValue(item) || stringValue(objectValue(item).name))
    .filter(Boolean);
}

export function pageMetadata(
  document: Document,
  finalUrl: string,
): ArticleMetadata {
  const schema = articleSchema(document);
  const schemaImages = asArray(schema.image)
    .map((image) => {
      const obj = objectValue(image);
      return absoluteUrl(
        stringValue(image) ||
          stringValue(obj.url) ||
          stringValue(obj.contentUrl),
        finalUrl,
      );
    })
    .filter((url): url is string => Boolean(url));
  const socialImages = Array.from(
    document.querySelectorAll(
      'meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"], link[rel="image_src"]',
    ),
    (node) =>
      absoluteUrl(
        node.getAttribute("content") || node.getAttribute("href"),
        finalUrl,
      ),
  ).filter((url): url is string => Boolean(url));
  const tags = [
    ...names(schema.keywords),
    ...names(schema.articleSection),
    metaContent(document, "keywords") || "",
  ].flatMap((value) => value.split(/[,;]/));
  const time =
    document.querySelector(".vp-date time") ||
    document.querySelector(".vp-date") ||
    document.querySelector("time[datetime], time");
  return {
    title:
      stringValue(schema.headline) ||
      stringValue(schema.name) ||
      textOf(
        document.querySelector(
          "article h1, main h1, h1.entry-title, .page-title",
        ),
      ) ||
      metaContent(document, "og:title", "twitter:title") ||
      textOf(document.querySelector("h1, h2.big-title")),
    lead:
      stringValue(schema.description) ||
      stringValue(schema.abstract) ||
      metaContent(document, "og:description", "description"),
    author: names(schema.author).join(", ") || metaContent(document, "author"),
    publishedAt:
      normalizeDate(schema.datePublished) ||
      normalizeDate(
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
        ),
      ) ||
      normalizeDate(time?.getAttribute("datetime")) ||
      normalizeDate(textOf(time)) ||
      normalizeDate(visiblePublishedAt(document)),
    modifiedAt:
      normalizeDate(schema.dateModified) ||
      normalizeDate(
        metaContent(
          document,
          "article:modified_time",
          "og:modified_time",
          "dateModified",
          "last-modified",
        ),
      ),
    language:
      names(schema.inLanguage)[0] || document.documentElement.lang || null,
    tags: uniqueStrings(tags),
    images: uniqueStrings([...socialImages, ...schemaImages]),
  };
}

const MONTH_MAP: Record<string, string> = {
  jaanuar: "01",
  january: "01",
  veebruar: "02",
  february: "02",
  märts: "03",
  marts: "03",
  march: "03",
  aprill: "04",
  april: "04",
  mai: "05",
  may: "05",
  juuni: "06",
  june: "06",
  juuli: "07",
  july: "07",
  august: "08",
  september: "09",
  oktoober: "10",
  october: "10",
  november: "11",
  detsember: "12",
  december: "12",
};

function visiblePublishedAt(document: Document): string | null {
  const selectors = [
    ".card-text.vp-date",
    ".node__details__meta strong",
    ".news-detail__date",
    ".the_title small",
    ".date-tags",
    ".block-title",
    "article .post-date",
    "article .article-date",
    "article .published",
    "article [class*='date']",
    "main [class*='date']",
    "article > p:first-child",
  ];
  const monthNames =
    "jaanuar|veebruar|märts|marts|aprill|mai|juuni|juuli|august|september|oktoober|november|detsember|january|february|march|april|may|june|july|august|september|october|november|december";
  const datePattern = new RegExp(
    [
      "\\b\\d{1,2}[./-]\\d{1,2}[./-]20\\d{2}\\b",
      `\\b\\d{1,2}\\.?\\s+(?:${monthNames})\\w*\\s+20\\d{2}(?:,\\s*\\d{1,2}[.:]\\d{2})?\\b`,
      `\\b(?:${monthNames})\\s+\\d{1,2},?\\s+20\\d{2}\\b`,
    ].join("|"),
    "i",
  );
  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      const text = cleanText(node.textContent);
      if (text.length > 160) continue;
      const match = datePattern.exec(text);
      if (match) return match[0];
    }
  }
  return null;
}

// Preserve local wall-clock times when the source provides no UTC offset.
export function normalizeDate(value: unknown): string | null {
  const raw = stringValue(value);
  if (!raw) return null;
  const estonian =
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:(?:\s*\|\s*|\s+|,\s*|T)(\d{1,2})[.:](\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      raw,
    );
  const namedMonth =
    /^(\d{1,2})\.?\s+([a-zäöüõ]+)\s+(\d{4})(?:(?:,\s*|\s+)(\d{1,2})[.:](\d{2})(?::(\d{2}))?)?$/i.exec(
      raw,
    );
  const englishMonthFirst =
    /^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})(?:(?:,\s*|\s+)(\d{1,2})[.:](\d{2})(?::(\d{2}))?)?$/i.exec(
      raw,
    );
  let iso = raw;
  if (estonian) {
    const [, day, month, year, hour, minute, second, offset] = estonian;
    iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (hour) {
      iso += `T${hour.padStart(2, "0")}:${minute}:${second || "00"}${offset || ""}`;
    }
  } else if (namedMonth) {
    const [, day, monthWord, year, hour, minute, second] = namedMonth;
    const lowered = monthWord.toLowerCase();
    const monthKey = Object.keys(MONTH_MAP).find((key) =>
      lowered.startsWith(key),
    );
    if (!monthKey) return null;
    iso = `${year}-${MONTH_MAP[monthKey]}-${day.padStart(2, "0")}`;
    if (hour) iso += `T${hour.padStart(2, "0")}:${minute}:${second || "00"}`;
  } else if (englishMonthFirst) {
    const [, monthWord, day, year, hour, minute, second] = englishMonthFirst;
    const lowered = monthWord.toLowerCase();
    const monthKey = Object.keys(MONTH_MAP).find((key) =>
      lowered.startsWith(key),
    );
    if (!monthKey) return null;
    iso = `${year}-${MONTH_MAP[monthKey]}-${day.padStart(2, "0")}`;
    if (hour) iso += `T${hour.padStart(2, "0")}:${minute}:${second || "00"}`;
  } else if (/^(?:[a-z]{3},? )?\d{1,2} [a-z]{3} \d{2,4} /i.test(raw)) {
    const time = Date.parse(raw);
    return Number.isNaN(time) ? null : new Date(time).toISOString();
  }
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      iso,
    );
  if (!match) return null;
  const [, date, clock, offset] = match;
  const day = new Date(date);
  if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(date))
    return null;
  if (!clock) return date;
  const zone = (offset || "")
    .toUpperCase()
    .replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const result = `${date}T${clock}${zone}`;
  return Number.isNaN(Date.parse(result)) ? null : result;
}
