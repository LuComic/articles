import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  recordToMarkdown,
  safeSlug,
  tryExtractArticle,
  type UrlRow,
} from "../src/index.js";

type LiveResult = {
  url: string;
  source_domain: string | null;
  success: boolean;
  title: string | null;
  published_at: string | null;
  images: string[];
  links: string[];
  extraction_method: string | null;
  content_length_chars: number;
  markdown_path: string | null;
  errors: string[];
};

const args = parseArgs(process.argv.slice(2));
const inputPath = resolve(args.input);
const outputDir = resolve(args.output);
const rows = JSON.parse(await readFile(inputPath, "utf8")) as UrlRow[];
const selected = capPerSource(rows, args.maxPerSource);
await mkdir(outputDir, { recursive: true });

const results = await mapConcurrent(selected, args.concurrency, async (row) => {
  const extracted = await tryExtractArticle(row, {
    timeoutMs: args.timeoutMs,
    retries: 0,
  });
  const record = extracted.record;
  let markdownPath: string | null = null;
  if (record) {
    const fileName = `${safeSlug(record.url, record.title)}.md`;
    markdownPath = resolve(outputDir, fileName);
    await writeFile(markdownPath, recordToMarkdown(record), "utf8");
  }
  const result: LiveResult = {
    url: row.url,
    source_domain: row.source_domain || null,
    success: Boolean(record),
    title: record?.title || null,
    published_at: record?.published_at || null,
    images: record?.images || [],
    links: (record?.links || []).slice(0, args.maxLinksPerArticle),
    extraction_method: record?.extraction_method || null,
    content_length_chars: record?.content_length_chars || 0,
    markdown_path: markdownPath,
    errors: extracted.errors.map(
      (error) => `${error.extraction_method}: ${error.message}`,
    ),
  };
  console.log(
    `${result.success ? "OK" : "FAIL"} ${result.source_domain || "unknown"} ${result.url}`,
  );
  return result;
});

const successes = results.filter((result) => result.success);
const report = {
  generated_at: new Date().toISOString(),
  input_path: inputPath,
  limits: {
    max_articles_per_source: args.maxPerSource,
    max_links_per_article: args.maxLinksPerArticle,
  },
  summary: {
    attempted: results.length,
    successful: successes.length,
    failed: results.length - successes.length,
    with_published_at: successes.filter((result) => result.published_at).length,
    with_images: successes.filter((result) => result.images.length).length,
  },
  results,
};
const reportPath = resolve(outputDir, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report.summary));
console.log(`Report: ${reportPath}`);

function parseArgs(values: string[]) {
  const options = {
    input: "../../services/news-pipeline/extracting-urls/news_urls.json",
    output: "/tmp/news-markdown-live-test",
    maxPerSource: 5,
    maxLinksPerArticle: 5,
    concurrency: 4,
    timeoutMs: 15_000,
  };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const next = values[index + 1];
    if (!next) continue;
    if (value === "--input") options.input = next;
    else if (value === "--output") options.output = next;
    else if (value === "--max-per-source") options.maxPerSource = Number(next);
    else if (value === "--max-links-per-article")
      options.maxLinksPerArticle = Number(next);
    else if (value === "--concurrency") options.concurrency = Number(next);
    else if (value === "--timeout-ms") options.timeoutMs = Number(next);
    else continue;
    index += 1;
  }
  for (const [name, number] of Object.entries({
    maxPerSource: options.maxPerSource,
    maxLinksPerArticle: options.maxLinksPerArticle,
    concurrency: options.concurrency,
    timeoutMs: options.timeoutMs,
  })) {
    if (!Number.isFinite(number) || number < 1) {
      throw new Error(`${name} must be a positive number`);
    }
  }
  return options;
}

function capPerSource(rows: UrlRow[], maximum: number): UrlRow[] {
  const counts = new Map<string, number>();
  return rows.filter((row) => {
    const source = row.source_domain || new URL(row.url).hostname;
    const count = counts.get(source) || 0;
    if (count >= maximum) return false;
    counts.set(source, count + 1);
    return true;
  });
}

async function mapConcurrent<T, U>(
  values: T[],
  concurrency: number,
  work: (value: T) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(values.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await work(values[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, worker),
  );
  return results;
}
