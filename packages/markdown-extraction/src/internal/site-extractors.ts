import { extractFromHtml } from "@extractus/article-extractor";
import { Readability } from "@mozilla/readability";
import type { UrlRow } from "../types.js";
import { cleanBody, parseDocument, RELATED_CONTENT, textOf } from "./dom.js";
import type { Candidate, HtmlExtractor } from "./types.js";
import { cleanText, domainFromUrl } from "./utils.js";

export const deterministicSelectorExtract: HtmlExtractor = Object.assign(
  deterministicSelectorExtractImpl,
  { methodName: "deterministic_site_family_selectors" },
);

export const extractusExtract: HtmlExtractor = Object.assign(
  extractusExtractImpl,
  { methodName: "extractus_article_extractor" },
);

export const readabilityExtract: HtmlExtractor = Object.assign(
  readabilityExtractImpl,
  { methodName: "readability_boilerplate_removal" },
);

export function isArchiveOrTeaserPage(document: Document): boolean {
  const inMainContent = (node: Element) => !node.closest(RELATED_CONTENT);
  const nonTeaserNews = Array.from(
    document.querySelectorAll(
      "article.node--type-news:not(.node--view-mode-teaser)",
    ),
  ).filter((node) => inMainContent(node) && !isInTeaser(node));
  if (nonTeaserNews.length === 1) {
    return false;
  }
  const teasers = Array.from(
    document.querySelectorAll(".node--view-mode-teaser, article.teaser"),
  ).filter(inMainContent);
  if (teasers.length >= 2) {
    return true;
  }
  const main = document.querySelector("main") || document.body || document;
  const articles = Array.from(main.querySelectorAll("article")).filter(
    inMainContent,
  );
  if (articles.length >= 2) {
    const linkedCards = articles.filter(
      (art) =>
        Boolean(
          art.querySelector("h2 a[href], h3 a[href], a.read-more[href]"),
        ) && !art.querySelector("h1"),
    );
    if (
      linkedCards.length >= 2 &&
      !main.querySelector(
        "article.node--view-mode-full, .field--name-field-news-components",
      )
    ) {
      return true;
    }
  }
  return false;
}

function isInTeaser(node: Element | null): boolean {
  return Boolean(node?.closest(".node--view-mode-teaser, article.teaser"));
}

function nonOverlappingElements(nodes: HTMLElement[]): HTMLElement[] {
  const kept: HTMLElement[] = [];
  for (const node of nodes) {
    if (kept.includes(node)) continue;
    if (kept.some((existing) => existing.contains(node))) continue;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (node.contains(kept[i])) {
        kept.splice(i, 1);
      }
    }
    kept.push(node);
  }
  return kept;
}

function combineElements(
  document: Document,
  nodes: HTMLElement[],
): HTMLElement | null {
  const filtered = nonOverlappingElements(nodes);
  if (!filtered.length) return null;
  if (filtered.length === 1) return filtered[0];
  const wrapper = document.createElement("div");
  for (const node of filtered) {
    wrapper.append(node.cloneNode(true));
  }
  return wrapper;
}

function deterministicSelectorExtractImpl(
  row: UrlRow,
  document: Document,
  finalUrl: string,
): Candidate {
  if (isArchiveOrTeaserPage(document)) {
    throw new Error("Archive or multi-teaser page detected");
  }
  const domain = (cleanText(row.source_domain) || domainFromUrl(finalUrl) || "")
    .toLowerCase()
    .replace(/^www\./, "");
  if (domain === "cooppank.ee" || domain === "kaupmeesteliit.ee") {
    const coop = domain === "cooppank.ee";
    const article = document.querySelector(
      coop ? "main .content-block__content:has(> h1)" : "noscript > article",
    );
    // The noscript article stores the category before the date and intro after it.
    const parts = article?.querySelectorAll<HTMLElement>(
      coop ? ":scope > .text, :scope > .jsx-parser" : ":scope > time ~ *",
    );
    const body = parts && combineElements(document, Array.from(parts));
    if (article && body) {
      return {
        title: textOf(article.querySelector("h1")),
        body: cleanBody(body, finalUrl),
        extractionMethod: deterministicSelectorExtract.methodName,
        extractionConfidence: "high",
      };
    }
  }
  const leadSelector =
    ".field--name-field-lead-text, .field--name-field-summary-news";
  const allComponents = Array.from(
    document.querySelectorAll<HTMLElement>(
      ".field--name-field-news-components",
    ),
  ).filter((node) => !isInTeaser(node));
  const pageLead =
    Array.from(document.querySelectorAll<HTMLElement>(leadSelector)).find(
      (node) => !isInTeaser(node),
    ) || null;
  const candidateArticle = (node: Element | null): HTMLElement | null => {
    const art = node?.closest<HTMLElement>("article") || null;
    return art && !isInTeaser(art) ? art : null;
  };
  const drupal =
    candidateArticle(allComponents[0] || null) ||
    Array.from(
      document.querySelectorAll<HTMLElement>(
        "article.node--type-news:not(.node--view-mode-teaser), article.node--type-article:not(.node--view-mode-teaser)",
      ),
    ).find((node) => !isInTeaser(node)) ||
    candidateArticle(pageLead);
  const scope = drupal || document;
  const lead =
    Array.from(scope.querySelectorAll<HTMLElement>(leadSelector)).find(
      (node) => !isInTeaser(node),
    ) || pageLead;

  let body: HTMLElement | null = null;
  let high = true;

  if (drupal || allComponents.length || lead || domain === "stat.ee") {
    const drupalContainers = Array.from(
      scope.querySelectorAll<HTMLElement>(
        ".field--name-body, .field--name-field-news-components",
      ),
    ).filter((node) => !isInTeaser(node));
    body = combineElements(document, drupalContainers);
    // Some Drupal templates put prose and rich components directly in the news node.
    if (!body && drupal) {
      body = drupal.cloneNode(true) as HTMLElement;
      for (const item of body.querySelectorAll(
        `h1, ${leadSelector}, .field--name-field-news-authors, .field--name-field-keywords, .vp-date, footer`,
      ))
        item.remove();
    }
    if (!body) {
      const sections = Array.from(
        scope.querySelectorAll<HTMLElement>(
          ".field--name-field-text-section-content",
        ),
      ).filter((node) => !isInTeaser(node));
      body = combineElements(document, sections);
    }
  }
  if (!body && (domain === "politsei.ee" || domain === "rescue.ee")) {
    body = document.querySelector("main#maincontent section.componentized");
  }
  if (!body) {
    body =
      document.querySelector<HTMLElement>("article.post .entry-content") ||
      document.querySelector<HTMLElement>(
        '.entry-content, [itemprop~="articleBody"], .article-body, .post-content',
      );
    if (isInTeaser(body)) body = null;
    high = false;
  }
  if (!body) throw new Error("No specific article body selector matched");

  const tags = Array.from(
    scope.querySelectorAll(
      ".field--name-field-keywords a, .field--name-field-keywords .field__item",
    ),
    (node) => cleanText(node.textContent),
  );
  return {
    title: textOf(
      scope.querySelector("h1.entry-title, h1.page-title, article h1, main h1"),
    ),
    lead: textOf(lead),
    body: cleanBody(body, finalUrl),
    author: textOf(scope.querySelector(".field--name-field-news-authors")),
    tags,
    extractionMethod: deterministicSelectorExtract.methodName,
    extractionConfidence: high ? "high" : "medium",
  };
}

async function extractusExtractImpl(
  _row: UrlRow,
  document: Document,
  finalUrl: string,
): Promise<Candidate> {
  const article = await extractFromHtml(
    document.documentElement.outerHTML,
    finalUrl,
    {
      descriptionLengthThreshold: 0,
      contentLengthThreshold: 200,
    },
  );
  if (!article?.content)
    throw new Error("Article extractor returned no content");
  return {
    title: article.title,
    lead: article.description,
    body: cleanBody(parseDocument(article.content, finalUrl).body, finalUrl),
    author: article.author,
    publishedAt: article.published,
    extractionMethod: extractusExtract.methodName,
    extractionConfidence: "medium",
  };
}

function readabilityExtractImpl(
  _row: UrlRow,
  document: Document,
  finalUrl: string,
): Candidate {
  const parsed = new Readability(document.cloneNode(true) as Document, {
    charThreshold: 200,
  }).parse();
  if (!parsed?.content) throw new Error("Readability returned no content");
  return {
    title: parsed.title,
    lead: parsed.excerpt,
    body: cleanBody(parseDocument(parsed.content, finalUrl).body, finalUrl),
    author: parsed.byline,
    publishedAt: parsed.publishedTime,
    language: parsed.lang,
    extractionMethod: readabilityExtract.methodName,
    extractionConfidence: "medium",
  };
}
