import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ArticleRecord,
  ExtractionError,
  ToMarkdownOptions,
  UrlRow,
} from "../types.js";
import { bodyMedia, composeBodyMarkdown, textOfElement } from "./dom.js";
import { normalizeDate } from "./metadata.js";
import type { Candidate } from "./types.js";
import {
  cleanText,
  domainFromUrl,
  markdownYamlValue,
  nowIso,
  occurrences,
  uniqueStrings,
} from "./utils.js";

const DEFAULT_MIN_BODY_CHARS = 280;
const DEFAULT_SHORT_FEED_CHARS = 120;
const BOILERPLATE_PHRASES = [
  "kupsiseid",
  "küpsiseid",
  "cookie",
  "noustun",
  "nõustun",
  "avaleht",
  "juurdepääsetavus",
  "privaatsuspoliitika",
];

export function articleRecord(
  row: UrlRow,
  finalUrl: string,
  candidate: Candidate,
) {
  const title =
    cleanText(candidate.title) || cleanText(row.discovered_title) || null;
  const lead = cleanText(candidate.lead) || null;
  const bodyText = textOfElement(candidate.body);
  const bodyMarkdown = composeBodyMarkdown(
    title,
    lead,
    candidate.body,
    bodyText,
  );
  const media = bodyMedia(candidate.body);
  const paragraphs = bodyText.split(/\n{2,}/).filter((part) => part.trim());
  const sourceDomain =
    cleanText(row.source_domain) ||
    domainFromUrl(finalUrl) ||
    domainFromUrl(row.url);

  const record: ArticleRecord = {
    url: row.url,
    final_url: finalUrl !== row.url ? finalUrl : null,
    source_domain: sourceDomain,
    source_name: cleanText(row.source_name) || null,
    title,
    lead,
    body_text: bodyText,
    body_markdown: bodyMarkdown,
    author: cleanText(candidate.author) || null,
    published_at:
      normalizeDate(candidate.publishedAt) ||
      normalizeDate(row.discovered_published_at),
    modified_at:
      normalizeDate(candidate.modifiedAt) ||
      normalizeDate(row.discovered_modified_at),
    tags: uniqueStrings(candidate.tags || []),
    language:
      cleanText(candidate.language) ||
      cleanText(row.discovered_language) ||
      "et",
    images: uniqueStrings([...(candidate.images || []), ...media.images]),
    links: media.links,
    extraction_method: candidate.extractionMethod,
    extraction_confidence: candidate.extractionConfidence,
    ...(candidate.feedContentKind
      ? { feed_content_kind: candidate.feedContentKind }
      : {}),
    content_length_chars: bodyText.length,
    paragraph_count: paragraphs.length,
    retrieved_at: nowIso(),
  };
  return { record, linkDensity: media.linkDensity };
}

export function isSoft404(value: string): boolean {
  const label = cleanText(value).replace(
    /^(?:error\s+)?404(?:\s*[-–—:|]\s*|\s+|$)/i,
    "",
  );
  return (
    /^(?:lehekülge ei leitud|lehte ei leitud|page not found|not found)(?:$|[\s.!|:–—-])/i.test(
      label,
    ) || /^(?:error\s+)?404$/i.test(cleanText(value))
  );
}

export function isSoft404Title(value: string): boolean {
  return value.split(/\s*[|–—]\s*|\s+-\s+/).some(isSoft404);
}

export function candidateScore(
  record: ArticleRecord,
  linkDensity: number,
): number {
  // Repeated navigation and lists of links should not outweigh additional prose.
  const paragraphs = uniqueStrings(record.body_text.split(/\n{2,}/));
  const uniqueLength = paragraphs.join(" ").length;
  const proseLength =
    (0.9 * uniqueLength + 0.1 * record.content_length_chars) *
    (1 - linkDensity);
  const structured = paragraphs.filter(
    (paragraph) => paragraph.length >= 60,
  ).length;
  // Reader-mode excerpts often repeat the first paragraph verbatim.
  const distinctLead =
    record.lead && !cleanText(record.body_text).includes(record.lead);
  const metadata = [
    record.author,
    record.published_at,
    distinctLead,
    record.tags.length,
  ].filter(Boolean).length;
  return proseLength + Math.min(structured, 20) * 20 + metadata * 5;
}

export function acceptRecord(
  record: ArticleRecord,
  options: ToMarkdownOptions,
  linkDensity: number,
): [boolean, string | null] {
  const problem = validationError(record, options, linkDensity);
  return [problem === null, problem];
}

export function recordToMarkdown(record: ArticleRecord): string {
  const frontmatter: Record<string, unknown> = {
    title: record.title,
    source: record.source_name,
    source_domain: record.source_domain,
    url: record.url,
    final_url: record.final_url,
    published_at: record.published_at,
    modified_at: record.modified_at,
    author: record.author,
    language: record.language,
    tags: record.tags,
    extraction_method: record.extraction_method,
    extraction_confidence: record.extraction_confidence,
    retrieved_at: record.retrieved_at,
  };
  const yaml = Object.entries(frontmatter)
    .map(([key, value]) => `${key}: ${markdownYamlValue(value)}`)
    .join("\n");
  return `---\n${yaml}\n---\n\n${record.body_markdown || ""}\n`;
}

export async function writeMarkdownFile(
  record: ArticleRecord,
  outputDir: string,
): Promise<string> {
  await mkdir(outputDir, { recursive: true });
  const path = join(outputDir, `${safeSlug(record.url, record.title)}.md`);
  await writeFile(path, recordToMarkdown(record), "utf8");
  return path;
}

export function safeSlug(url: string, title?: string | null): string {
  const parsed = new URL(url);
  const pathStem = parsed.pathname.split("/").filter(Boolean).at(-1);
  const stem = (title || pathStem || parsed.hostname).toLowerCase();
  const slug = stem
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70);
  const digest = createHash("sha1").update(url).digest("hex").slice(0, 10);
  return `${slug || "article"}-${digest}`;
}

export function errorRecord(
  row: UrlRow,
  errorTypeValue: string,
  message: string,
  method: string,
): ExtractionError {
  return {
    url: row.url,
    source_domain: cleanText(row.source_domain) || null,
    error_type: errorTypeValue,
    message,
    extraction_method: method,
    retrieved_at: nowIso(),
  };
}

function validationError(
  record: ArticleRecord,
  options: ToMarkdownOptions,
  linkDensity: number,
): string | null {
  if (!record.url) {
    return "missing_url";
  }
  if (!record.title) {
    return "missing_title";
  }
  if (!record.body_text) {
    return "empty_body";
  }
  if (
    isSoft404Title(record.title) ||
    (record.body_text.length < 600 && isSoft404(record.body_text))
  ) {
    return "soft_404";
  }
  if (linkDensity >= 0.6 && record.links.length >= 3) {
    return "high_link_density";
  }
  let minimum = options.minBodyChars ?? DEFAULT_MIN_BODY_CHARS;
  if (record.extraction_confidence === "high") {
    minimum = options.minHighConfidenceBodyChars ?? options.minBodyChars ?? 140;
  } else if (
    record.extraction_method === "feed_based_full_content" &&
    record.extraction_confidence === "low"
  ) {
    minimum = Math.min(
      minimum,
      options.allowShortFeedBodyChars ?? DEFAULT_SHORT_FEED_CHARS,
    );
  }
  if (record.body_text.length < minimum) return "body_too_short";
  const lowered = record.body_text.toLowerCase();
  const boilerplateHits = BOILERPLATE_PHRASES.reduce(
    (count, phrase) => count + occurrences(lowered, phrase),
    0,
  );
  if (boilerplateHits && boilerplateHits * 80 > record.body_text.length) {
    return "boilerplate_dominant";
  }
  if (!["high", "medium", "low"].includes(record.extraction_confidence)) {
    return "invalid_confidence";
  }
  return null;
}
