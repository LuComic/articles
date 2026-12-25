import type {
  ArticleExtractionResult,
  ArticleRecord,
  BatchExtractionResult,
  ExtractionError,
  ToMarkdownOptions,
  UrlRow,
} from "./types.js";
import { tryExtractArticle, writeMarkdownFile } from "./extractor.js";
import { errorRecord } from "./internal/records.js";
import {
  domainFromUrl,
  errorMessage,
  errorType,
  nowIso,
  sleep,
} from "./internal/utils.js";

export interface BatchExtractionOptions extends ToMarkdownOptions {
  outputDir?: string;
  concurrency?: number;
  perDomainDelayMs?: number;
  onProgress?: (event: {
    index: number;
    total: number;
    row: UrlRow;
  }) => void | Promise<void>;
  onResult?: (event: {
    index: number;
    total: number;
    row: UrlRow;
    record: ArticleRecord | null;
    errors: ExtractionError[];
  }) => void | Promise<void>;
}

export async function extractArticles(
  rows: UrlRow[],
  options: BatchExtractionOptions = {},
): Promise<BatchExtractionResult> {
  const startedAt = nowIso();
  const concurrency = options.concurrency ?? 4;
  const delay = options.perDomainDelayMs ?? 350;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError("concurrency must be a positive integer");
  }
  if (!Number.isFinite(delay) || delay < 0) {
    throw new RangeError("perDomainDelayMs must be non-negative");
  }

  const shared: ToMarkdownOptions = {
    ...options,
    feedCache: options.feedCache ?? new Map(),
    hostCooldowns: options.hostCooldowns ?? new Map(),
    perDomainDelayMs: delay,
  };
  const results: ArticleExtractionResult[] = [];
  const domains = new Map<string, number[]>();
  for (const [index, row] of rows.entries()) {
    const domain = domainFromUrl(row.url) || row.source_domain || "";
    const indices = domains.get(domain) || [];
    indices.push(index);
    domains.set(domain, indices);
  }

  // A worker holds one domain for one row, then returns it to the end of
  // the queue. Fresh domains run before any delayed repeat requests.
  const queue = Array.from(domains.values(), (indices) => ({
    indices,
    cursor: 0,
    readyAt: 0,
  }));
  async function worker() {
    while (queue.length) {
      const job = queue.shift()!;
      const wait = job.readyAt - Date.now();
      if (wait > 0) await sleep(wait);
      const index = job.indices[job.cursor++];
      const row = rows[index];
      const event = { index: index + 1, total: rows.length, row };
      await options.onProgress?.(event);
      let result: ArticleExtractionResult;
      try {
        result = await tryExtractArticle(row, shared);
        if (result.record && options.outputDir) {
          await writeMarkdownFile(result.record, options.outputDir);
        }
      } catch (error) {
        result = {
          record: null,
          errors: [
            errorRecord(
              row,
              errorType(error),
              errorMessage(error),
              "typescript_url_to_markdown_batch",
            ),
          ],
        };
      }
      results[index] = result;
      await options.onResult?.({ ...event, ...result });
      if (job.cursor < job.indices.length) {
        job.readyAt = Date.now() + delay;
        queue.push(job);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, worker),
  );

  const articles: ArticleRecord[] = [];
  const errors: ExtractionError[] = [];
  const allAttemptErrors: ExtractionError[] = [];
  const urls: BatchExtractionResult["urls"] = [];
  const failedUrls: BatchExtractionResult["failed_urls"] = [];
  const successfulUrls: string[] = [];

  for (const [index, row] of rows.entries()) {
    const { record, errors: attempts } = results[index];
    allAttemptErrors.push(...attempts);
    urls.push({
      url: row.url,
      row,
      success: Boolean(record),
      article_index: record ? articles.length : null,
      article_title: record?.title ?? null,
      article_method: record?.extraction_method ?? null,
      errors: attempts,
    });
    if (record) {
      articles.push(record);
      successfulUrls.push(row.url);
    } else {
      errors.push(...attempts);
      failedUrls.push({
        url: row.url,
        row,
        last_error: attempts.at(-1) || null,
        errors: attempts,
      });
    }
  }

  return {
    stats: {
      total_urls: rows.length,
      successful_urls: articles.length,
      failed_urls: failedUrls.length,
      success_rate: rows.length ? articles.length / rows.length : 0,
      failed_error_count: errors.length,
      attempt_error_count: allAttemptErrors.length,
      started_at: startedAt,
      finished_at: nowIso(),
    },
    urls,
    successful_urls: successfulUrls,
    failed_urls: failedUrls,
    articles,
    errors,
    all_attempt_errors: allAttemptErrors,
  };
}
