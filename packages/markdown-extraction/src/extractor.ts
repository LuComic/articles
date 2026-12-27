import type {
  ArticleExtractionResult,
  ArticleRecord,
  CandidateEvaluation,
  ExtractionError,
  ToMarkdownOptions,
  UrlInput,
  UrlRow,
} from "./types.js";
import { cleanBody, parseDocument } from "./internal/dom.js";
import { pageMetadata } from "./internal/metadata.js";
import { feedExtract, isFeedBacked } from "./internal/feed.js";
import { fetchUrl, HttpStatusError } from "./internal/fetch.js";
import {
  acceptRecord,
  articleRecord,
  candidateScore,
  errorRecord,
  isSoft404Title,
  recordToMarkdown,
  safeSlug,
  writeMarkdownFile,
} from "./internal/records.js";
import {
  deterministicSelectorExtract,
  extractusExtract,
  isArchiveOrTeaserPage,
  readabilityExtract,
} from "./internal/site-extractors.js";
import {
  domainFromUrl,
  errorMessage,
  errorType,
  validateHttpUrl,
} from "./internal/utils.js";

const COMBINED_METHOD = "typescript_url_to_markdown_fallback_extractor";

class ArticleExtractionError extends Error {
  readonly attempts: ExtractionError[];

  constructor(message: string, attempts: ExtractionError[]) {
    super(message);
    this.name = "ArticleExtractionError";
    this.attempts = attempts;
  }
}

export {
  ArticleExtractionError,
  recordToMarkdown,
  safeSlug,
  writeMarkdownFile,
};

export async function toMarkdown(
  input: UrlInput,
  options: ToMarkdownOptions = {},
): Promise<string> {
  const record = await extractArticle(input, options);
  if (options.includeFrontmatter === false) {
    return record.body_markdown;
  }
  return recordToMarkdown(record);
}

export async function extractArticle(
  input: UrlInput,
  options: ToMarkdownOptions = {},
): Promise<ArticleRecord> {
  const result = await tryExtractArticle(input, options);
  if (result.record) {
    return result.record;
  }
  const chain = result.errors
    .map((attempt) => `${attempt.extraction_method}: ${attempt.message}`)
    .join(" → ");
  throw new ArticleExtractionError(
    chain || "No extractor returned a valid article",
    result.errors,
  );
}

export async function tryExtractArticle(
  input: UrlInput,
  options: ToMarkdownOptions = {},
): Promise<ArticleExtractionResult> {
  const row = normalizeInput(input);
  const attempts: ExtractionError[] = [];
  let httpStatus: number | undefined;
  let url = row.url;
  for (let depth = 0; depth <= 1; depth++) {
    let fetched;
    try {
      fetched = await fetchUrl(url, options);
    } catch (error) {
      if (error instanceof HttpStatusError) httpStatus = error.status;
      attempts.push(
        errorRecord(
          { ...row, url },
          errorType(error),
          errorMessage(error),
          "fetch_article_html",
        ),
      );
      break;
    }
    if (!fetched.text) break;
    const result = await tryHtmlExtractors(
      row,
      fetched.text,
      fetched.finalUrl,
      options,
      attempts,
    );
    if (result?.record) return { record: result.record, errors: attempts };
    if (!result?.pointer) break;
    url = result.pointer;
  }

  if (isFeedBacked(row)) {
    const extracted = await tryFeedExtractor(row, options, attempts);
    if (extracted) {
      return { record: extracted, errors: attempts };
    }
  }

  // At most two HTML passes and one feed attempt. Bound third-party messages too.
  return {
    record: null,
    ...(httpStatus !== undefined && { httpStatus }),
    errors: attempts.map((attempt) => ({
      ...attempt,
      message: attempt.message.replace(/\s+/g, " ").slice(0, 256),
    })),
  };
}

function valitsusPointer(document: Document, finalUrl: string): string | null {
  const fields = document.querySelectorAll(
    ".field--name-field-lead-text, .field--name-field-summary-news, .field--name-field-news-components, .field--name-body, .article-body, .entry-content",
  );
  const sections = fields.length
    ? fields
    : document.querySelectorAll("main article, body > article");
  const currentPath = new URL(finalUrl).pathname;
  const targets = new Set<string>();
  let length = 0;
  for (const section of sections) {
    const text = section.textContent.replace(/\s+/g, " ").trim();
    length += text.length;
    if (length > 500) return null;
    const links = Array.from(section.querySelectorAll("a[href]"), (a) =>
      a.getAttribute("href")!,
    );
    // The Estonian lead sometimes contains a bare URL instead of an anchor.
    links.push(
      ...(text.match(/https?:\/\/[^\s<>"]+/gi) || []).map((url) =>
        url.replace(/[.,;)]+$/, ""),
      ),
    );
    for (const link of links) {
      const target = URL.parse(link, finalUrl);
      if (
        !target ||
        !/^https?:$/.test(target.protocol) ||
        target.username ||
        target.password ||
        target.port ||
        domainFromUrl(target.href) !== "valitsus.ee" ||
        !/^\/(en\/news|uudised)\/[^/]+\/?$/.test(target.pathname) ||
        target.pathname === currentPath
      )
        return null;
      target.hash = "";
      targets.add(target.href);
    }
  }
  return targets.size === 1 ? [...targets][0] : null;
}

async function tryHtmlExtractors(
  row: UrlRow,
  html: string,
  finalUrl: string,
  options: ToMarkdownOptions,
  attempts: ExtractionError[],
): Promise<{ record: ArticleRecord | null; pointer: string | null } | null> {
  let document: Document;
  let metadata;
  try {
    document = parseDocument(html, finalUrl);
    metadata = pageMetadata(document, finalUrl);
  } catch (error) {
    attempts.push(
      errorRecord(
        row,
        errorType(error),
        errorMessage(error),
        "parse_article_html",
      ),
    );
    return null;
  }
  if (
    [document.title, document.querySelector("h1")?.textContent || ""].some(
      isSoft404Title,
    )
  ) {
    attempts.push(
      errorRecord(
        row,
        "soft_404",
        "Page reports article not found",
        deterministicSelectorExtract.methodName,
      ),
    );
    return null;
  }
  if (isArchiveOrTeaserPage(document)) {
    attempts.push(
      errorRecord(
        row,
        "archive_or_teaser_page",
        "Page contains multiple article teasers rather than a single article",
        deterministicSelectorExtract.methodName,
      ),
    );
    return null;
  }

  let best: ArticleRecord | null = null;
  let bestScore = -Infinity;
  const evaluations: CandidateEvaluation[] = [];
  for (const extractor of [
    deterministicSelectorExtract,
    extractusExtract,
    readabilityExtract,
  ]) {
    try {
      // Both reader-mode extractors receive the same page, including resolved lazy images.
      if (extractor === extractusExtract) {
        const body = cleanBody(document.body, finalUrl);
        for (const footer of body.querySelectorAll(
          "body > footer, main > footer, [role=contentinfo]",
        )) {
          footer.remove();
        }
        document.body.replaceWith(body);
      }
      const candidate = await extractor(row, document, finalUrl);
      const { record, linkDensity } = articleRecord(row, finalUrl, {
        ...candidate,
        title: metadata.title || candidate.title || document.title,
        lead:
          (extractor === deterministicSelectorExtract && candidate.lead) ||
          metadata.lead ||
          candidate.lead,
        author: metadata.author || candidate.author,
        publishedAt: metadata.publishedAt || candidate.publishedAt,
        modifiedAt: metadata.modifiedAt || candidate.modifiedAt,
        language: metadata.language || candidate.language,
        images: metadata.images,
        tags: [...(candidate.tags || []), ...(metadata.tags || [])],
      });
      const [ok, problem] = acceptRecord(record, options, linkDensity);
      if (ok) {
        const score =
          Math.round(candidateScore(record, linkDensity) * 100) / 100;
        evaluations.push({
          method: candidate.extractionMethod,
          status: "valid",
          score,
          content_length_chars: record.content_length_chars,
          confidence: record.extraction_confidence,
          selected: false,
          error: null,
        });
        if (score > bestScore) {
          best = record;
          bestScore = score;
        }
        if (
          extractor === deterministicSelectorExtract &&
          record.extraction_confidence === "high"
        )
          break;
        continue;
      }
      evaluations.push({
        method: candidate.extractionMethod,
        status: "rejected",
        score: null,
        content_length_chars: record.content_length_chars,
        confidence: record.extraction_confidence,
        selected: false,
        error: problem || "validation_failed",
      });
      attempts.push(
        errorRecord(
          row,
          problem || "validation_failed",
          `${candidate.extractionMethod} validation failed: ${problem}`,
          candidate.extractionMethod,
        ),
      );
    } catch (error) {
      evaluations.push({
        method: extractor.methodName,
        status: "error",
        score: null,
        content_length_chars: 0,
        confidence: null,
        selected: false,
        error: `${errorType(error)}: ${errorMessage(error)}`,
      });
      attempts.push(
        errorRecord(
          row,
          errorType(error),
          errorMessage(error),
          extractor.methodName,
        ),
      );
    }
  }
  if (best) {
    const winningEval = evaluations.find(
      (ev) => ev.status === "valid" && ev.method === best!.extraction_method,
    );
    if (winningEval) winningEval.selected = true;
    best.fallback_chain = [
      ...attempts.map((attempt) => attempt.extraction_method),
      `${best.extraction_method}:success`,
    ];
    best.candidate_evaluations = evaluations;
    best.combined_extraction_method = COMBINED_METHOD;
  }
  const pointer =
    !best &&
    domainFromUrl(row.url) === "valitsus.ee" &&
    domainFromUrl(finalUrl) === "valitsus.ee" &&
    evaluations.some((evaluation) => evaluation.error === "body_too_short")
      ? valitsusPointer(document, finalUrl)
      : null;
  return { record: best, pointer };
}

async function tryFeedExtractor(
  row: UrlRow,
  options: ToMarkdownOptions,
  attempts: ExtractionError[],
): Promise<ArticleRecord | null> {
  try {
    const candidate = await feedExtract(row, options);
    const { record, linkDensity } = articleRecord(row, row.url, candidate);
    const [ok, problem] = acceptRecord(record, options, linkDensity);
    if (ok) {
      record.fallback_chain = [
        ...attempts.map((attempt) => attempt.extraction_method),
        "feed_based_full_content:success",
      ];
      record.combined_extraction_method = COMBINED_METHOD;
      return record;
    }
    attempts.push(
      errorRecord(
        row,
        problem || "validation_failed",
        `feed_based_full_content validation failed: ${problem}`,
        "feed_based_full_content",
      ),
    );
  } catch (error) {
    attempts.push(
      errorRecord(
        row,
        errorType(error),
        errorMessage(error),
        "feed_based_full_content",
      ),
    );
  }
  return null;
}

function normalizeInput(input: UrlInput): UrlRow {
  const row =
    typeof input === "string"
      ? { url: input }
      : input instanceof URL
        ? { url: input.toString() }
        : { ...input };
  if (!row.url || typeof row.url !== "string") {
    throw new TypeError(
      "Expected a URL string, URL object, or URL row with url",
    );
  }
  validateHttpUrl(row.url);
  return row;
}
