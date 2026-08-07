#!/usr/bin/env python3
"""Normalize a Markdown source table into the news-pipeline source schema."""

from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse, urlunparse

MARKDOWN_LINK_RE = re.compile(r"\[[^\]]*\]\((https?://[^)]+)\)", re.I)
RAW_URL_RE = re.compile(r"https?://[^\s<>|)]+", re.I)
ARTICLE_PATH_RE = re.compile(
    r"/(uudised|uudis|news|pressiteated|pressiteade|press-release|press)/[^/?#]{8,}",
    re.I,
)
DATED_PATH_RE = re.compile(r"/20\d{2}([/-]\d{1,2}){1,2}(?:/|$)", re.I)
NON_ARTICLE_SLUGS = {
    "kogemuslood",
    "koik-postitused",
    "lobistidega-kohtumised",
    "meie_uudised",
    "soprade_uudised",
    "rss-voog",
    "rss",
    "feed",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def clean_cell(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def normalize_url(value: str) -> str | None:
    parsed = urlparse(value.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    path = parsed.path.rstrip("/") or "/"
    return urlunparse(
        (parsed.scheme.lower(), parsed.netloc.lower(), path, "", parsed.query, "")
    )


def source_domain(url: str) -> str:
    return urlparse(url).netloc.lower().removeprefix("www.")


def website_url(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}"


def is_probable_article(url: str) -> bool:
    path = urlparse(url).path.rstrip("/")
    if path.rsplit("/", 1)[-1].lower() in NON_ARTICLE_SLUGS:
        return False
    return bool(ARTICLE_PATH_RE.search(path) or DATED_PATH_RE.search(path))


def links_from_cell(value: str) -> list[str]:
    matches = MARKDOWN_LINK_RE.findall(value)
    if not matches:
        matches = RAW_URL_RE.findall(value)
    normalized = [normalize_url(match) for match in matches]
    return list(dict.fromkeys(url for url in normalized if url))


def parse_markdown_table(path: Path, max_links_per_source: int) -> list[dict]:
    sources: list[dict] = []
    seen_domains: set[str] = set()
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.lstrip().startswith("|"):
            continue
        cells = [clean_cell(cell) for cell in line.strip().strip("|").split("|")]
        if len(cells) < 4 or not any("http" in cell.lower() for cell in cells):
            continue
        name, links_cell, organization_type, rank_cell = cells[:4]
        links = links_from_cell(links_cell)[:max_links_per_source]
        if not links:
            continue
        try:
            rank = int(rank_cell)
        except ValueError as exc:
            raise ValueError(f"Invalid rank on line {line_number}: {rank_cell!r}") from exc

        domain = source_domain(links[0])
        if domain in seen_domains:
            raise ValueError(f"Duplicate source domain on line {line_number}: {domain}")
        seen_domains.add(domain)
        routes = []
        for url in links:
            direct_article = is_probable_article(url)
            routes.append(
                {
                    "url": url,
                    "route_type": "article" if direct_article else "source_page",
                    "access_method": "html",
                    "http_status": None,
                    "quality_score": None,
                    "title": "TASK_SOURCES.md input",
                    "latest_items": (
                        [{"title": name, "url": url, "published_at": ""}]
                        if direct_article
                        else []
                    ),
                }
            )
        sources.append(
            {
                "organization": {
                    "name": name,
                    "registry_code": None,
                    "type": organization_type,
                    "parent": None,
                    "discovered_from": ["task_sources_markdown"],
                },
                "rank": rank,
                "confidence": None,
                "website": website_url(links[0]),
                "domain": domain,
                "articles_news_routes": routes,
            }
        )
    return sources


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Normalize TASK_SOURCES.md into public_sector_sources.json."
    )
    parser.add_argument("--input", default="../../../TASK_SOURCES.md")
    parser.add_argument("--output", default="public_sector_sources.json")
    parser.add_argument("--max-links-per-source", type=int, default=5)
    args = parser.parse_args()
    if args.max_links_per_source < 1:
        parser.error("--max-links-per-source must be at least 1")

    input_path = Path(args.input)
    output_path = Path(args.output)
    sources = parse_markdown_table(input_path, args.max_links_per_source)
    route_count = sum(len(source["articles_news_routes"]) for source in sources)
    root = {
        "generated_at": now_iso(),
        "script_version": "task-sources-0.1",
        "country": "Estonia",
        "summary": {
            "organizations_discovered": len(sources),
            "domains_discovered": len(sources),
            "article_news_routes_discovered": route_count,
            "high_quality_article_news_routes": 0,
        },
        "sources": sources,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(root, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Wrote {len(sources)} sources and {route_count} links to {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
