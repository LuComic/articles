import { describe, expect, it, vi } from "vitest";
import {
  extractArticles,
  UnsupportedContentTypeError,
  recordToMarkdown,
  toMarkdown,
  tryExtractArticle,
} from "../src/index.js";
import { parseDocument } from "../src/internal/dom.js";
import { fetchUrl } from "../src/internal/fetch.js";
import type { ToMarkdownOptions, UrlRow } from "../src/index.js";

const longParagraph = [
  "This article body is intentionally long enough to pass validation.",
  "It has real sentence structure, enough distinct words, and no dominant boilerplate.",
  "The extractor should keep the meaningful paragraphs and ignore navigation.",
  "This mirrors the public-sector news article pages where body text can be nested in fields.",
].join(" ");

describe("url-to-markdown extractor", () => {
  it("uses deterministic public-sector selectors first", async () => {
    const row: UrlRow = {
      url: "https://valitsus.ee/uudised/important-update",
      source_domain: "valitsus.ee",
      source_name: "Government Office",
      discovered_title: "Important update",
    };
    const html = `<!doctype html>
      <html lang="et">
        <head><meta property="article:published_time" content="2026-01-01"></head>
        <body>
          <main>
            <article class="node--type-news">
              <h1>Important update</h1>
              <div class="field--name-field-lead-text">Short lead</div>
              <div class="field--name-field-news-components">
                <div class="field--name-field-text-section-content">
                  <p>${longParagraph}</p>
                  <p>${longParagraph}</p>
                </div>
              </div>
            </article>
          </main>
        </body>
      </html>`;

    const result = await tryExtractArticle(row, testOptions(html, row.url));

    expect(result.record?.extraction_method).toBe(
      "deterministic_site_family_selectors",
    );
    expect(result.record?.fallback_chain).toEqual([
      "deterministic_site_family_selectors:success",
    ]);
    expect(recordToMarkdown(result.record!)).toContain("# Important update");
  });

  it("returns markdown from the public toMarkdown(url) API", async () => {
    const url = "https://example.test/uudised/markdown-api";
    const html = `<!doctype html>
      <html>
        <head>
          <meta property="og:title" content="Markdown API">
          <meta name="description" content="Lead sentence">
        </head>
        <body>
          <article>
            <h1>Markdown API</h1>
            <p>${longParagraph}</p>
            <p><a href="/more">More info</a></p>
          </article>
        </body>
      </html>`;

    const markdown = await toMarkdown(url, testOptions(html, url));

    expect(markdown).toContain('title: "Markdown API"');
    expect(markdown).toContain("# Markdown API");
    expect(markdown).toContain("[More info](https://example.test/more)");
  });

  it("falls back to RSS/Atom content for feed-backed URL rows", async () => {
    const row: UrlRow = {
      url: "https://example.test/uudised/feed-story",
      source_domain: "example.test",
      route_url: "https://example.test/rss.xml",
      route_type: "rss",
    };
    const feedBody = `${longParagraph} ${longParagraph}`;
    const feed = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <item>
            <title>Feed story</title>
            <link>${row.url}</link>
            <description><![CDATA[<p>${feedBody}</p>]]></description>
            <pubDate>Tue, 02 Jun 2026 10:00:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`;
    const fetcher: typeof fetch = async (input) => {
      const requested = String(input);
      if (requested.endsWith("rss.xml")) {
        return new Response(feed, {
          status: 200,
          headers: { "content-type": "application/rss+xml; charset=utf-8" },
        });
      }
      return new Response("Missing", { status: 404, statusText: "Not Found" });
    };

    const result = await tryExtractArticle(row, {
      fetch: fetcher,
      retries: 0,
    });

    expect(result.record?.extraction_method).toBe("feed_based_full_content");
    expect(result.record?.title).toBe("Feed story");
    expect(result.record?.published_at).toBe("2026-06-02T10:00:00.000Z");
  });
});

function testOptions(html: string, url: string): ToMarkdownOptions {
  return {
    retries: 0,
    minBodyChars: 120,
    fetch: async () =>
      new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    headers: { "x-test-url": url },
  };
}

const ministry = "https://www.agri.ee/uudised/teade";
const notice = (body: string) => `<h1>Ametlik teade</h1>
  <div class="field--name-field-news-components">${body}</div>`;
const htmlResponse = (html: string) =>
  new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

describe("article bodies and metadata", () => {
  it("recognizes an unlisted ministry and keeps all VPortal components in order", async () => {
    const html = `<main><article class="node--type-news">
      <h1>Uus kava</h1>
      <div class="field--name-field-lead-text">Kava ülevaade</div>
      <a href="/outside"><img src="/outside.png"></a>
      <div class="field--name-field-news-components">
        <div class="field--name-field-text-section-content"><p>${longParagraph}</p></div>
        <blockquote>Oluline tsitaat</blockquote>
        <div class="callout">Oluline märkus</div>
        <details><summary>Lisainfo</summary>Vastus<ul><li>Esimene punkt</li></ul></details>
        <table><tr><th>Piirkond</th><th>Arv</th></tr><tr><td>Tartu</td><td>12</td></tr></table>
        <figure><img data-src="/photo.jpg" src="placeholder.gif" alt="Foto"><figcaption>Foto autor</figcaption></figure>
        <img srcset="/small.png 300w, /big.png 1200w">
        <picture><source srcset="/picture.webp 2x"><img src="/fallback.png"></picture>
        <a href="/info">Vaata veel</a>
        <a href="#top">Algus</a><a href="mailto:test@example.org">E-post</a>
        <a href="tel:123">Telefon</a><a href="javascript:void(0)">Klõps</a>
        <div class="share-buttons"><a href="/share">Jaga</a></div>
        <aside><img src="/unrelated.png">Muu</aside><form>Otsi</form>
        <nav>Menüü</nav><div class="related-articles">Seotud lood</div>
        <div class="breadcrumb">Avaleht</div><button class="print-button">Prindi</button>
        <style>.unused{}</style><script>tracker()</script>
      </div></article></main>`;
    const { record, errors } = await tryExtractArticle(
      ministry,
      testOptions(html, ministry),
    );
    expect(errors).toEqual([]);
    expect(record?.extraction_confidence).toBe("high");
    expect(record?.lead).toBe("Kava ülevaade");
    expect(record?.body_markdown).toMatch(
      /> Oluline tsitaat[\s\S]*Oluline märkus[\s\S]*Lisainfo[\s\S]*-\s+Esimene punkt/,
    );
    expect(record?.body_markdown).toContain("**Lisainfo**\n\nVastus");
    expect(record?.body_markdown).toContain("| Tartu | 12 |");
    expect(record?.body_markdown).toContain("Foto autor");
    expect(record?.body_markdown).not.toMatch(
      /outside|Jaga|Muu|Otsi|Menüü|Seotud lood|Avaleht|Prindi|tracker|unused|mailto:|tel:|javascript:|#top/,
    );
    expect(record?.links).toEqual(["https://www.agri.ee/info"]);
    expect(record?.images).toEqual(
      ["photo.jpg", "big.png", "picture.webp"].map(
        (name) => `https://www.agri.ee/${name}`,
      ),
    );
    for (const image of record!.images)
      expect(record!.body_markdown).toContain(image);
  });

  it.each([
    [
      "agency.test",
      '<article class="node--type-article"><div class="field--name-body">',
    ],
    [
      "agency.test",
      '<div class="field--name-field-lead-text">Lead</div><div class="field--name-body">',
    ],
    ["agency.test", '<article class="node--type-news">'],
    ["stat.ee", '<div class="field--name-body">'],
    ["politsei.ee", '<main id="maincontent"><section class="componentized">'],
    ["rescue.ee", '<main id="maincontent"><section class="componentized">'],
  ])("recognizes %s using %s", async (host, opening) => {
    const url = `https://${host}/story`;
    const html = `<h1>Uudis</h1>${opening}<p>${longParagraph}</p>`;
    const result = await tryExtractArticle(url, testOptions(html, url));
    expect(result.record?.extraction_confidence).toBe("high");
    expect(result.record?.body_text).toBe(longParagraph);
  });

  it("runs generic extraction for an unknown main and enriches it from JSON-LD", async () => {
    const url = "https://example.test/news";
    const html = `<head><title>Other title</title>
      <script type="application/ld+json">{bad json</script>
      <script type="application/ld+json">[{"@graph":[{"@type":"WebSite"},{
        "@type":["Thing","ReportageNewsArticle"],"headline":"Uus uuring",
        "description":"Uuring valmis täna.","inLanguage":"et-EE",
        "author":[{"name":"Kati Tamm"},"Mati Kask"],"keywords":"Tervis, Uuring",
        "datePublished":"03.04.2026 | 08:15","dateModified":"2026-04-04T12:15:00+03:00",
        "image":[{"url":"/hero.jpg"},"/photo.jpg"]
      }]}]</script></head>
      <main><nav>Menüü</nav><article><h1>Uus uuring</h1>
      <p>${longParagraph}</p><p>${longParagraph}</p>
      </article><footer>Footer noise</footer></main>`;
    const { record, errors } = await tryExtractArticle(
      url,
      testOptions(html, url),
    );
    expect(errors[0].extraction_method).toBe(
      "deterministic_site_family_selectors",
    );
    expect(record?.extraction_method).toMatch(
      /^(extractus_article_extractor|readability_boilerplate_removal)$/,
    );
    expect(record?.body_markdown).not.toMatch(/Menüü|Footer noise/);
    expect(record).toMatchObject({
      title: "Uus uuring",
      lead: "Uuring valmis täna.",
      author: "Kati Tamm, Mati Kask",
      language: "et-EE",
      tags: ["Tervis", "Uuring"],
      published_at: "2026-04-03T08:15:00",
      modified_at: "2026-04-04T12:15:00+03:00",
      images: [
        "https://example.test/hero.jpg",
        "https://example.test/photo.jpg",
      ],
    });
  });

  it.each(["Article", "NewsArticle"])(
    "enriches a high-confidence page with %s JSON-LD",
    async (type) => {
      const html = `<script type="application/ld+json">{"@type":"${type}",
      "headline":"Teade","author":{"name":"Amet"},"keywords":["Majandus","Transport"],
      "datePublished":"02.06.2026 10:00","dateModified":"03.06.2026"}</script>
      <div class="field--name-field-news-components">${longParagraph}</div>`;
      const { record } = await tryExtractArticle(
        ministry,
        testOptions(html, ministry),
      );
      expect(record).toMatchObject({
        title: "Teade",
        author: "Amet",
        tags: ["Majandus", "Transport"],
        published_at: "2026-06-02T10:00:00",
        modified_at: "2026-06-03",
        extraction_confidence: "high",
      });
    },
  );

  it("resolves linked author and image nodes and normalizes a visible Estonian date", async () => {
    const html = `<script type="application/ld+json">{"@graph":[
      {"@type":"NewsArticle","author":{"@id":"#author"},"image":{"@id":"#image"}},
      {"@type":"Person","@id":"#author","name":"Kadi Kuusk"},
      {"@type":"ImageObject","@id":"#image","contentUrl":"/cover.png"}
    ]}</script><div class="card-text vp-date">06.07.2026 | 14:32</div>${notice(longParagraph)}`;
    const { record } = await tryExtractArticle(
      ministry,
      testOptions(html, ministry),
    );
    expect(record).toMatchObject({
      author: "Kadi Kuusk",
      published_at: "2026-07-06T14:32:00",
      images: ["https://www.agri.ee/cover.png"],
    });
  });

  it.each(['itemprop="articleBody"', 'class="entry-content"'])(
    "recognizes a specific body with %s and excludes adjacent widgets",
    async (attribute) => {
      const html = `<h1>Uudis</h1><main><nav>Nav</nav><div ${attribute}>
        <p>${longParagraph.slice(0, 130)}</p></div><aside>Related</aside></main>`;
      const { record } = await tryExtractArticle(
        ministry,
        testOptions(html, ministry),
      );
      expect(record?.extraction_method).toBe(
        "deterministic_site_family_selectors",
      );
      expect(record?.body_text).toBe(longParagraph.slice(0, 130).trim());
    },
  );

  it("chooses a complete generic extraction over a valid WordPress stub", async () => {
    const html = `<title>Old town</title><article class="post"><h1>Old town</h1>
      <div class="entry-content"><p>${longParagraph}</p></div>
      <p>Continuation of the story. ${longParagraph}</p>
      <p>Final assessment. ${longParagraph}</p></article>`;
    const { record } = await tryExtractArticle(
      ministry,
      testOptions(html, ministry),
    );
    expect(record?.body_markdown).toContain("Final assessment");
    expect(record?.extraction_method).not.toBe(
      "deterministic_site_family_selectors",
    );
  });

  it("accepts 140-character official notices and respects the configurable minimum", async () => {
    const body = longParagraph.slice(0, 140);
    const options = { fetch: async () => htmlResponse(notice(body)) };
    const accepted = await tryExtractArticle(ministry, options);
    expect(accepted.record?.content_length_chars).toBe(140);
    expect(accepted.record?.extraction_confidence).toBe("high");
    const rejected = await tryExtractArticle(ministry, {
      ...options,
      minHighConfidenceBodyChars: 141,
    });
    expect(rejected.record).toBeNull();
    expect(rejected.errors[0].error_type).toBe("body_too_short");
  });

  it.each([
    "Lehekülge ei leitud",
    "Lehte ei leitud",
    "Page not found",
    "404 Not Found",
    "Amet | Lehte ei leitud",
  ])(
    "rejects a soft 404 with heading %s even with enough text",
    async (title) => {
      const html = `<title>${title} | Amet</title>${notice(longParagraph)}`;
      const result = await tryExtractArticle(
        ministry,
        testOptions(html, ministry),
      );
      expect(result.record).toBeNull();
      expect(result.errors[0].error_type).toBe("soft_404");
    },
  );

  it("rejects archives dominated by linked headlines", async () => {
    const html = notice(
      Array.from(
        { length: 18 },
        (_, i) =>
          `<p><a href="/${i}">Viimased uudised ja teadaanded number ${i}</a></p>`,
      ).join(""),
    );
    const result = await tryExtractArticle(
      ministry,
      testOptions(html, ministry),
    );
    expect(result.record).toBeNull();
    expect(result.errors[0].error_type).toBe("high_link_density");
  });
});

describe("HTTP handling", () => {
  it.each([400, 401, 403, 404, 410])(
    "does not retry HTTP %i",
    async (status) => {
      const fetch = vi.fn(async () => new Response("Missing", { status }));
      const result = await tryExtractArticle(ministry, {
        fetch,
        retries: 2,
        retryDelayMs: 0,
      });
      expect(result.record).toBeNull();
      expect(result.httpStatus).toBe(status);
      expect(result.errors[0].message).toContain(`HTTP ${status}`);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("retries network errors, aborts and 503 responses", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(new DOMException("Timeout", "AbortError"))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(htmlResponse(notice(longParagraph)));
    const result = await tryExtractArticle(ministry, {
      fetch,
      retries: 3,
      retryDelayMs: 0,
    });
    expect(result.record?.body_text).toBe(longParagraph);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it.each(["2", "Tue, 02 Jun 2026 10:00:02 GMT"])(
    "honors Retry-After %s for 429",
    async (retryAfter) => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date("2026-06-02T10:00:00Z"));
        const fetch = vi
          .fn()
          .mockResolvedValueOnce(
            new Response("", {
              status: 429,
              headers: { "Retry-After": retryAfter },
            }),
          )
          .mockResolvedValueOnce(htmlResponse("Recovered"));
        const result = fetchUrl(ministry, {
          fetch,
          retries: 1,
          retryDelayMs: 0,
        });
        await vi.advanceTimersByTimeAsync(1999);
        expect(fetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect((await result).text).toBe("Recovered");
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    "application/pdf",
    "image/png",
    "audio/mpeg",
    "video/mp4",
    "application/octet-stream",
  ])("rejects %s without decoding or retrying", async (type) => {
    const response = new Response(notice(longParagraph), {
      headers: { "Content-Type": type },
    });
    const read = vi.spyOn(response, "arrayBuffer");
    const fetch = vi.fn(async () => response);
    await expect(
      fetchUrl(ministry, { fetch, retries: 2 }),
    ).rejects.toBeInstanceOf(UnsupportedContentTypeError);
    expect(read).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    const result = await tryExtractArticle(ministry, {
      fetch: async () =>
        new Response("", { headers: { "Content-Type": type } }),
    });
    expect(result.errors[0].error_type).toBe("UnsupportedContentTypeError");
    expect(result.errors[0].message).toContain(type);
  });
});

describe("batch extraction", () => {
  it("shares one in-flight feed request per batch and starts fresh next time", async () => {
    const feedUrl = "https://feeds.test/rss.xml";
    const rows = ["a", "b", "c"].map((id) => ({
      url: `https://${id}.test/news`,
      route_url: feedUrl,
      route_type: "rss",
    }));
    const feed = `<rss><channel>${rows
      .map(
        ({ url }, i) => `<item>
      <title>News ${i}</title><link>${url}</link>
      <description><![CDATA[<p>${longParagraph}</p>]]></description>
      </item>`,
      )
      .join("")}</channel></rss>`;
    let calls = 0;
    const fetch: typeof globalThis.fetch = async (input) => {
      if (String(input) !== feedUrl) return new Response("", { status: 404 });
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(feed, {
        headers: { "content-type": "application/rss+xml" },
      });
    };
    const first = await extractArticles(rows, { fetch });
    expect(first.articles.map((record) => record.title)).toEqual([
      "News 0",
      "News 1",
      "News 2",
    ]);
    expect(first.stats.attempt_error_count).toBe(3);
    expect(calls).toBe(1);
    await extractArticles(rows, { fetch });
    expect(calls).toBe(2);
  });

  it("bounds concurrency across domains, serializes each host and restores input order", async () => {
    const rows = [
      "a.test/slow",
      "www.a.test/fast",
      "b.test/missing",
      "c.test/fast",
      "b.test/fast",
    ].map((path) => ({ url: `https://${path}` }));
    const active = new Set<string>();
    const started: string[] = [];
    let overlap = false;
    let peak = 0;
    const fetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      const host = url.hostname.replace(/^www\./, "");
      if (active.has(host)) overlap = true;
      active.add(host);
      started.push(String(input));
      peak = Math.max(peak, active.size);
      await new Promise((resolve) =>
        setTimeout(resolve, url.pathname === "/slow" ? 30 : 1),
      );
      active.delete(host);
      if (url.pathname === "/missing") return new Response("", { status: 404 });
      return htmlResponse(notice(longParagraph));
    };
    const result = await extractArticles(rows, {
      fetch,
      concurrency: 2,
      perDomainDelayMs: 0,
    });
    expect(peak).toBe(2);
    expect(overlap).toBe(false);
    expect(started.slice(0, 2)).toEqual([rows[0].url, rows[2].url]);
    expect(result.urls.map((status) => status.url)).toEqual(
      rows.map((row) => row.url),
    );
    expect(result.urls.map((status) => status.article_index)).toEqual([
      0,
      1,
      null,
      2,
      3,
    ]);
    expect(result.articles.map((record) => record.url)).toEqual(
      rows.filter((_, i) => i !== 2).map((row) => row.url),
    );
    expect(result.failed_urls.map((failure) => failure.url)).toEqual([
      rows[2].url,
    ]);
  });

  it("waits the default 350 ms between rows on a domain", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => new Response("", { status: 404 }));
      const pending = extractArticles(
        [{ url: ministry }, { url: ministry + "2" }],
        { fetch },
      );
      await vi.advanceTimersByTimeAsync(349);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending).stats.failed_urls).toBe(2);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves mixed Drupal body and multiple news-components containers", async () => {
    const html = `<!doctype html><html lang="et"><body>
      <article class="node--type-news">
        <h1>Segasisu uudis</h1>
        <div class="field--name-body"><p>Esimene lõik body väljas olulise taustaga.</p></div>
        <div class="field--name-field-news-components">
          <div class="field--name-field-text-section-content"><p>Teine lõik esimeses komponentide plokis.</p></div>
        </div>
        <div class="field--name-field-news-components">
          <div class="field--name-field-text-section-content"><p>Kolmas lõik teises komponentide plokis.</p></div>
        </div>
      </article></body></html>`;
    const result = await tryExtractArticle(
      { url: ministry },
      testOptions(html, ministry),
    );
    expect(result.record?.extraction_confidence).toBe("high");
    expect(result.record?.body_text).toContain("Esimene lõik body väljas");
    expect(result.record?.body_text).toContain("Teine lõik esimeses");
    expect(result.record?.body_text).toContain("Kolmas lõik teises");
  });

  it("rejects multi-teaser Drupal archive pages instead of accepting teaser #1", async () => {
    const html = `<!doctype html><html lang="et"><body><main>
      <article class="node--type-news node--view-mode-teaser">
        <h2><a href="/uudised/uudis-1">Uudis 1</a></h2>
        <div class="field--name-field-lead-text">Lead 1</div>
        <div class="field--name-field-news-components"><p>${longParagraph}</p></div>
      </article>
      <article class="node--type-news node--view-mode-teaser">
        <h2><a href="/uudised/uudis-2">Uudis 2</a></h2>
        <div class="field--name-field-lead-text">Lead 2</div>
        <div class="field--name-field-news-components"><p>${longParagraph}</p></div>
      </article>
    </main></body></html>`;
    const result = await tryExtractArticle(
      { url: ministry },
      testOptions(html, ministry),
    );
    expect(result.record).toBeNull();
    expect(result.errors.at(-1)?.error_type).toBe("archive_or_teaser_page");
  });

  it("uses feed_urls provenance, canonical utm matching, prefixed Atom and XHTML content", async () => {
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
        <atom:entry>
          <atom:title>Prefixed Atom Story</atom:title>
          <atom:link rel="alternate" href="http://www.news.ee/en/news/test/?utm_source=rss&amp;id=5"/>
          <atom:published>2026-12-20T09:00:00Z</atom:published>
          <atom:content type="xhtml">
            <div xmlns="http://www.w3.org/1999/xhtml"><p>${longParagraph}</p></div>
          </atom:content>
        </atom:entry>
      </atom:feed>`;
    const row: UrlRow = {
      url: "https://news.ee/en/news/test?id=5",
      source_domain: "news.ee",
      route_url: "https://news.ee/sitemap.xml",
      route_type: "sitemap",
      feed_urls: ["https://news.ee/atom.xml"],
      discovered_modified_at: "2026-12-24",
      discovered_language: "en",
    };
    const fetcher: typeof fetch = async (input) => {
      if (String(input).endsWith("atom.xml")) {
        return new Response(atomXml, {
          status: 200,
          headers: { "content-type": "application/atom+xml; charset=utf-8" },
        });
      }
      return new Response("down", { status: 500 });
    };
    const result = await tryExtractArticle(row, {
      fetch: fetcher,
      retries: 0,
    });
    expect(result.record?.extraction_method).toBe("feed_based_full_content");
    expect(result.record?.feed_content_kind).toBe("full");
    expect(result.record?.language).toBe("en");
    expect(result.record?.modified_at).toBe("2026-12-24");
    expect(result.record?.body_text).toContain("public-sector news article");
  });

  it("decodes UTF-8 Estonian bytes mislabeled as ISO-8859-1 and rejects PDF magic bytes", async () => {
    const utf8Html = Buffer.from(
      `<!doctype html><html lang="et"><body><article class="node--type-news">
        <h1>Õiguskantsleri teade</h1>
        <div class="field--name-body"><p>Õun ja jõgi: ${longParagraph}</p></div>
      </article></body></html>`,
      "utf8",
    );
    const mislabeled = await tryExtractArticle(
      { url: ministry },
      {
        retries: 0,
        fetch: async () =>
          new Response(utf8Html, {
            status: 200,
            headers: { "content-type": "text/html; charset=ISO-8859-1" },
          }),
      },
    );
    expect(mislabeled.record?.title).toBe("Õiguskantsleri teade");
    expect(mislabeled.record?.body_text).toContain("Õun ja jõgi");

    const pdfAsText = await tryExtractArticle(
      { url: "https://agency.ee/uudised/dokument" },
      {
        retries: 0,
        fetch: async () =>
          new Response(Buffer.from("%PDF-1.7\n1 0 obj\n"), {
            status: 200,
            headers: { "content-type": "text/plain" },
          }),
      },
    );
    expect(pdfAsText.record).toBeNull();
    expect(pdfAsText.errors[0]?.error_type).toBe("UnsupportedContentTypeError");
  });

  it("allows explanatory articles quoting Lehte ei leitud and records candidate_evaluations", async () => {
    const html = `<!doctype html><html lang="et"><body><article class="post">
      <h1 class="entry-title">Miks kuvati portaalis veateadet Lehte ei leitud</h1>
      <div class="entry-content"><p>Kasutajad kohtasid eile veateadet Lehte ei leitud seoses hooldustöödega. ${longParagraph}</p></div>
      <div class="extra"><p>${longParagraph}</p><p>${longParagraph}</p></div>
    </article></body></html>`;
    const result = await tryExtractArticle(
      { url: "https://agency.ee/uudised/veateade", discovered_language: "et" },
      testOptions(html, "https://agency.ee/uudised/veateade"),
    );
    expect(result.record).not.toBeNull();
    expect(result.record?.candidate_evaluations?.length).toBeGreaterThanOrEqual(2);
    expect(
      result.record?.candidate_evaluations?.some((ev) => ev.selected),
    ).toBe(true);
  });

  it("extracts Estonian written month dates and og:image hero metadata", async () => {
    const html = `<!doctype html><html lang="et">
      <head>
        <meta property="og:image" content="/images/hero.jpg">
      </head>
      <body><article class="node--type-news">
        <h1>Majandusülevaade</h1>
        <div class="news-detail__date">12. mai 2026, 14:30</div>
        <div class="field--name-body"><p>${longParagraph}</p></div>
      </article></body></html>`;
    const result = await tryExtractArticle(
      { url: ministry },
      testOptions(html, ministry),
    );
    expect(result.record?.published_at).toBe("2026-05-12T14:30:00");
    expect(result.record?.images).toContain(
      new URL("/images/hero.jpg", ministry).href,
    );
  });

  it("extracts published_at from Yoast WebPage JSON-LD and visible block-title dates", async () => {
    const html = `<!doctype html><html lang="en-US">
      <head>
        <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":"Nasdaq welcomes Timbro Group","datePublished":"2026-11-30T13:02:17+00:00"}]}</script>
      </head>
      <body><main>
        <h2 class="big-title">Nasdaq welcomes Timbro Group to the First North market</h2>
        <h2 class="block-title">30.11.2026 <em>RIG, TLN, VLN</em></h2>
        <p>${longParagraph}</p><p>${longParagraph}</p>
      </main></body></html>`;
    const result = await tryExtractArticle(
      { url: "https://nasdaqbaltic.com/news/timbro" },
      testOptions(html, "https://nasdaqbaltic.com/news/timbro"),
    );
    expect(result.record?.published_at).toBe("2026-11-30T13:02:17+00:00");
  });

  it("extracts DD-MM-YYYYTHH:MM:SS+ZZ:ZZ meta dates and visible English month dates", async () => {
    const html = `<!doctype html><html lang="et">
      <head>
        <meta property="article:published_time" content="18-12-2026T00:00:00+02:00">
      </head>
      <body><article>
        <h1>Prognoos: majanduskasvu periood</h1>
        <p>${longParagraph}</p><p>${longParagraph}</p>
      </article></body></html>`;
    const result = await tryExtractArticle(
      { url: "https://www.eestipank.ee/press/prognoos-18122026" },
      testOptions(html, "https://www.eestipank.ee/press/prognoos-18122026"),
    );
    expect(result.record?.published_at).toBe("2026-12-18T00:00:00+02:00");

    const visibleHtml = `<!doctype html><html lang="en">
      <body><main>
        <h1>Press release</h1>
        <div class="block-title">30.11.2026 <em>RIG, TLN, VLN</em></div>
        <p>${longParagraph}</p><p>${longParagraph}</p>
      </main></body></html>`;
    const visibleResult = await tryExtractArticle(
      { url: "https://example.org/news/release" },
      testOptions(visibleHtml, "https://example.org/news/release"),
    );
    expect(visibleResult.record?.published_at).toBe("2026-11-30");
  });
});

describe("site-specific article layouts", () => {
  it("combines only direct Coop Pank text and JSX blocks", async () => {
    const url = "https://www.cooppank.ee/uudised/update";
    const html = `<main><div class="content-block__content">
      <h1>Bank update</h1><p class="text--size-small">16.12.2026</p>
      <div class="text">Opening paragraph</div>
      <div class="jsx-parser"><div class="text">${longParagraph}</div></div>
      <div class="social"><div class="text">Share this</div></div>
    </div></main>`;
    const { record } = await tryExtractArticle(url, testOptions(html, url));
    expect(record?.extraction_confidence).toBe("high");
    expect(record?.body_text.replace(/\s+/g, " ")).toBe(
      `Opening paragraph ${longParagraph}`,
    );
  });

  it("keeps the Kaupmeeste Liit intro and blocks after the date", async () => {
    const url = "https://kaupmeesteliit.ee/uudised/update";
    const html = `<body><noscript><article>
      <h1>Retail update</h1><p>UUDISED</p><time>2026-11-09</time>
      <p>Opening paragraph</p><div data-block-type="paragraph">${longParagraph}</div>
    </article></noscript></body>`;
    const { record } = await tryExtractArticle(url, testOptions(html, url));
    expect(record?.title).toBe("Retail update");
    expect(record?.body_text.replace(/\s+/g, " ")).toBe(
      `Opening paragraph ${longParagraph}`,
    );
  });

  const cards = `<article class="teaser"><h2><a href="/one">One</a></h2></article>
    <article class="teaser"><h2><a href="/two">Two</a></h2></article>`;
  it.each(["aside", 'section class="related-posts"'])(
    "ignores Employers cards in %s",
    async (container) => {
      const url = "https://employers.ee/story";
      const html = `<main><article><h1>Employers update</h1>
        <div class="entry-content"><p>${longParagraph}</p></div></article>
        <${container}>${cards}</${container.split(" ")[0]}></main>`;
      const { record } = await tryExtractArticle(url, testOptions(html, url));
      expect(record?.body_text).toContain(longParagraph);
      expect(record?.body_text).not.toContain("One");
    },
  );

  it("rejects the same cards in an Employers listing", async () => {
    const url = "https://employers.ee/news";
    const result = await tryExtractArticle(
      url,
      testOptions(`<main>${cards}</main>`, url),
    );
    expect(result.record).toBeNull();
    expect(result.errors[0].error_type).toBe("archive_or_teaser_page");
  });

  it("silences malformed CSS while forwarding other jsdom errors", () => {
    const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const doc = parseDocument("<style>}</style><p>Kept</p>", ministry);
      expect(doc.body.textContent).toBe("Kept");
      expect(stderr).not.toHaveBeenCalled();
      doc.defaultView!.alert("unsupported");
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining("alert"));
    } finally {
      stderr.mockRestore();
    }
  });
});

describe("Valitsus pointer articles", () => {
  const url = "https://www.valitsus.ee/uudised/statement";
  const target = "https://www.valitsus.ee/en/news/statement";
  const pointer = (lead: string) =>
    htmlResponse(`
    <div class="field--name-field-lead-text">${lead}</div>
    ${notice("<p>Full statement available in English.</p>")}`);

  it("follows a plain URL and uses the destination metadata", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(pointer(target))
      .mockResolvedValueOnce(
        htmlResponse(`<html lang="en"><article class="node--type-news">
        <h1>Full statement</h1><p>${longParagraph}</p></article></html>`),
      );
    const { record } = await tryExtractArticle(url, { fetch });
    expect(fetch).toHaveBeenNthCalledWith(2, target, expect.anything());
    expect(record).toMatchObject({
      url,
      final_url: target,
      language: "en",
      title: "Full statement",
    });
  });

  it("preserves HTTP status and bounded attempts on a failed follow-up", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(pointer(target))
      .mockResolvedValueOnce(
        new Response("", { status: 503, statusText: "x".repeat(600) }),
      );
    const result = await tryExtractArticle(url, { fetch, retries: 0 });
    expect(result.httpStatus).toBe(503);
    expect(result.errors[0].error_type).toBe("body_too_short");
    expect(result.errors.at(-1)?.url).toBe(target);
    expect(result.errors.at(-1)?.message.length).toBeLessThanOrEqual(256);
  });

  it("stops after one linked article and retains both sets of errors", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        pointer('<a href="/en/news/statement">English</a>'),
      )
      .mockResolvedValueOnce(pointer('<a href="/uudised/another">More</a>'));
    const result = await tryExtractArticle(url, { fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.record).toBeNull();
    expect(
      result.errors.filter(
        (error) =>
          error.extraction_method === "deterministic_site_family_selectors" &&
          error.error_type === "body_too_short",
      ),
    ).toHaveLength(2);
  });

  it.each([
    "https://other.example/en/news/story",
    target + " https://valitsus.ee/uudised/other",
  ])("does not follow unsafe or ambiguous targets %s", async (lead) => {
    const fetch = vi.fn().mockResolvedValueOnce(pointer(lead));
    const result = await tryExtractArticle(url, { fetch });
    expect(result.record).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
