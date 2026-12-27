import { detect } from "chardet";
import iconv from "iconv-lite";
import type { ToMarkdownOptions } from "../types.js";
import type { FetchResult } from "./types.js";
import { domainFromUrl, sleep, validateHttpUrl } from "./utils.js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0 Safari/537.36";
const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_RETRIES = 1;
const MAX_RETRY_AFTER_MS = 60_000;
const BINARY_EXTENSION_RE =
  /\.(?:pdf|zip|docx?|xlsx?|pptx?|jpe?g|png|gif|webp)$/i;

export class HttpStatusError extends Error {
  constructor(readonly status: number, statusText: string) {
    super(`HTTP ${status} ${statusText}`.trim());
  }
}

export class UnsupportedContentTypeError extends Error {
  constructor(readonly contentType: string) {
    super(`Unsupported content type: ${contentType}. Expected HTML or XML.`);
    this.name = "UnsupportedContentTypeError";
  }
}

function hasBinarySignature(body: Buffer): boolean {
  let offset = 0;
  while (offset < body.length && (body[offset] === 0x20 || body[offset] === 0x09 || body[offset] === 0x0a || body[offset] === 0x0d)) {
    offset += 1;
  }
  const head = body.subarray(offset, offset + 8);
  if (head.length < 4) return false;
  return (
    head.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ||
    head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
    head.subarray(0, 4).equals(Buffer.from("GIF8")) ||
    head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))
  );
}

function hasBinaryExtension(url: string): boolean {
  try {
    return BINARY_EXTENSION_RE.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    return Number.isFinite(ms) ? Math.min(MAX_RETRY_AFTER_MS, ms) : MAX_RETRY_AFTER_MS;
  }
  const time = Date.parse(trimmed);
  if (Number.isNaN(time)) return undefined;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, time - Date.now()));
}

async function waitForHostCooldown(
  url: string,
  options: ToMarkdownOptions,
): Promise<void> {
  const cooldowns = options.hostCooldowns;
  if (!cooldowns) return;
  const host = domainFromUrl(url) || "";
  if (!host) return;
  const readyAt = cooldowns.get(host) ?? 0;
  const wait = readyAt - Date.now();
  if (wait > 0) {
    await sleep(Math.min(MAX_RETRY_AFTER_MS, wait));
  }
}

function recordHostCooldown(
  url: string,
  delayMs: number,
  options: ToMarkdownOptions,
): void {
  const cooldowns = options.hostCooldowns;
  if (!cooldowns || delayMs <= 0) return;
  const host = domainFromUrl(url) || "";
  if (!host) return;
  const target = Date.now() + Math.min(MAX_RETRY_AFTER_MS, delayMs);
  if (target > (cooldowns.get(host) ?? 0)) {
    cooldowns.set(host, target);
  }
}

export async function fetchUrl(
  url: string,
  options: ToMarkdownOptions,
): Promise<FetchResult> {
  validateHttpUrl(url);
  const fetchImpl = options.fetch || fetch;
  const retries = options.retries ?? DEFAULT_RETRIES;
  const headers = {
    "User-Agent": options.userAgent || DEFAULT_USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "et-EE,et;q=0.9,en;q=0.8",
    ...options.headers,
  };

  for (let attempt = 0; ; attempt++) {
    await waitForHostCooldown(url, options);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    let response: Response | undefined;
    let body: Buffer | undefined;
    let failure: unknown;
    try {
      response = await fetchImpl(url, {
        headers,
        redirect: "follow",
        signal: controller.signal,
      });
      if (response.ok) {
        const contentType = response.headers.get("content-type") || "";
        const finalUrl = response.url || url;
        const mime = contentType.split(";")[0].trim().toLowerCase();
        if (
          (mime &&
            !/^(?:text\/(?:html|plain|xml)|application\/(?:xml|[\w.+-]+\+xml))$/.test(
              mime,
            )) ||
          hasBinaryExtension(finalUrl)
        ) {
          void response.body?.cancel().catch(() => {});
          throw new UnsupportedContentTypeError(contentType || finalUrl);
        }
        body = Buffer.from(await response.arrayBuffer());
        if (hasBinarySignature(body)) {
          throw new UnsupportedContentTypeError("binary document signature");
        }
      }
    } catch (error) {
      if (error instanceof UnsupportedContentTypeError) throw error;
      failure = error;
    } finally {
      clearTimeout(timeout);
    }

    if (response && body) {
      const contentType = response.headers.get("content-type") || "";
      if (options.perDomainDelayMs) {
        recordHostCooldown(response.url || url, options.perDomainDelayMs, options);
      }
      return {
        finalUrl: response.url || url,
        contentType,
        body,
        text: decodeBody(body, contentType),
      };
    }
    let delay: number | undefined;
    if (response && !response.ok) {
      void response.body?.cancel().catch(() => {});
      const { status, statusText } = response;
      failure = new HttpStatusError(status, statusText);
      if (status !== 429 && (status < 500 || status > 599)) throw failure;
      delay = retryAfterMs(response.headers.get("retry-after"));
      if (delay !== undefined) {
        recordHostCooldown(response.url || url, delay, options);
      }
    }
    if (attempt >= retries) throw failure;
    const waitMs = Math.min(
      MAX_RETRY_AFTER_MS,
      delay ?? (options.retryDelayMs ?? 350) * (attempt + 1),
    );
    await sleep(waitMs);
  }
}

function decodeBody(body: Buffer, contentType: string): string {
  const charset =
    charsetFromContentType(contentType) ||
    charsetFromMarkup(body) ||
    detect(body) ||
    "utf-8";
  const normalized = normalizeCharset(charset);
  // Some servers declare ISO-8859-1/Latin-1 while actually sending UTF-8 Estonian text.
  if (
    normalized === "iso-8859-1" ||
    normalized === "latin1" ||
    normalized === "windows-1252"
  ) {
    try {
      return new TextDecoder("utf-8", { fatal: true })
        .decode(body)
        .replace(/^\ufeff/, "");
    } catch {
      // Genuine Latin-1 / Windows-1252 bytes; decode as declared below.
    }
  }
  if (iconv.encodingExists(normalized)) {
    return iconv.decode(body, normalized).replace(/^\ufeff/, "");
  }
  return body.toString("utf8").replace(/^\ufeff/, "");
}

function charsetFromContentType(contentType: string): string | null {
  const match = /charset=([^;]+)/i.exec(contentType);
  return match ? match[1].trim().replace(/^["']|["']$/g, "") : null;
}

function charsetFromMarkup(body: Buffer): string | null {
  const prefix = body.subarray(0, 4096).toString("latin1");
  return (
    /<meta[^>]+charset=["']?\s*([^"'\s/>]+)/i.exec(prefix)?.[1] ||
    /<meta[^>]+content=["'][^"']*charset=([^"';\s]+)/i.exec(prefix)?.[1] ||
    /<\?xml[^>]+encoding=["']([^"']+)["']/i.exec(prefix)?.[1] ||
    null
  );
}

function normalizeCharset(charset: string): string {
  const lowered = charset.toLowerCase().replace(/^["']|["']$/g, "");
  if (lowered === "utf8") {
    return "utf-8";
  }
  return lowered;
}
