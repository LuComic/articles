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
import { fetchUrl } from "./internal/fetch.js";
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
import { errorMessage, errorType, validateHttpUrl } from "./internal/utils.js";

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
  const last = result.errors.at(-1);
  throw new ArticleExtractionError(
    last?.message || "No extractor returned a valid article",
    result.errors,
  );
}

export async function tryExtractArticle(
  input: UrlInput,
  options: ToMarkdownOptions = {},
): Promise<ArticleExtractionResult> {
  const row = normalizeInput(input);
  const attempts: ExtractionError[] = [];
  let html = "";
  let finalUrl = row.url;

  try {
    const fetched = await fetchUrl(row.url, options);
    html = fetched.text;
    finalUrl = fetched.finalUrl;
  } catch (error) {
    attempts.push(
      errorRecord(
        row,
        errorType(error),
        errorMessage(error),
        "fetch_article_html",
      ),
    );
  }

  if (html) {
    const extracted = await tryHtmlExtractors(
      row,
      html,
      finalUrl,
      options,
      attempts,
    );
    if (extracted) {
      return { record: extracted, errors: attempts };
    }
  }

  if (isFeedBacked(row)) {
    const extracted = await tryFeedExtractor(row, options, attempts);
    if (extracted) {
      return { record: extracted, errors: attempts };
    }
  }

  return { record: null, errors: attempts };
}

async function tryHtmlExtractors(
  row: UrlRow,
  html: string,
  finalUrl: string,
  options: ToMarkdownOptions,
  attempts: ExtractionError[],
): Promise<ArticleRecord | null> {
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
        const score = Math.round(candidateScore(record, linkDensity) * 100) / 100;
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
  return best;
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
