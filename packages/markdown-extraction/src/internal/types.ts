import type { ExtractionConfidence, UrlRow } from "../types.js";

export interface ArticleMetadata {
  title?: string | null;
  lead?: string | null;
  author?: string | null;
  publishedAt?: string | null;
  modifiedAt?: string | null;
  tags?: string[];
  language?: string | null;
  images?: string[];
}

export interface Candidate extends ArticleMetadata {
  body: HTMLElement;
  extractionMethod: string;
  extractionConfidence: ExtractionConfidence;
  feedContentKind?: "full" | "summary";
}

export type HtmlExtractor = ((
  row: UrlRow,
  document: Document,
  finalUrl: string,
) => Candidate | Promise<Candidate>) & {
  methodName: string;
};

export interface FetchResult {
  finalUrl: string;
  contentType: string;
  body: Buffer;
  text: string;
}
