from __future__ import annotations

import argparse
import codecs
import io
import json
import re
import sys
import threading
import time
import xml.etree.ElementTree as ET
from collections import defaultdict, deque
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse, urlunparse

import feedparser
import requests
from urllib3.util import Timeout

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline_url_rules import (  # noqa: E402
    ARTICLE_PATH_RE,
    ARTICLE_SECTIONS,
    DATED_PATH_RE,
    LANGUAGES,
    LISTING_ENDINGS,
    SKIP_EXTENSIONS,
    TRACKING_PARAMS,
    canonical_match_url,
    infer_language,
    looks_like_article_url,
    normalize_http_url,
    source_base_domain,
)

USER_AGENT = "PublicSectorNewsUrlExtractor/0.2 (Estonian public-sector news discovery)"
RETRY_STATUSES = {429, 500, 502, 503, 504}
MAX_RETRY_AFTER = 60.0
SITEMAP_RE = re.compile(r"<(?:[\w.-]+:)?(sitemapindex|urlset)\b", re.IGNORECASE)
FEED_RE = re.compile(r"<(?:[\w.-]+:)?(?:rss|feed|rdf)\b", re.IGNORECASE)
CHARSET_RE = re.compile(r"""\bcharset\s*=\s*["']?\s*([\w.:-]+)""", re.IGNORECASE)
DECLARATION_RE = re.compile(
    rb"""(?:<meta\b[^>]*?charset|<\?xml\b[^>]*?encoding)\s*=\s*["']?\s*([\w.:-]+)""",
    re.IGNORECASE,
)


@dataclass
class RouteContext:
    source_domain: str
    source_name: str
    route_url: str
    route_type: str
    source: dict[str, Any]
    route: dict[str, Any]


def now_iso() -> str:
    return datetime.now(UTC).astimezone().isoformat(timespec="seconds")


def clean_text(value: str | None) -> str:
    return re.sub(r"\s+", " ", unescape(value or "")).strip()


def normalize_url(url: str, base: str | None = None) -> str | None:
    return normalize_http_url(url, base, skip_extensions=True, strip_tracking=True)


def canonical_key(url: str) -> str:
    return canonical_match_url(url)


def looks_like_article(url: str, title: str = "", *, feed: bool = False) -> bool:
    return looks_like_article_url(url, title, feed=feed)


def decode_body(data: bytes, content_type: str) -> str:
    # requests defaults text/* to Latin-1 even when no charset was supplied.
    header = CHARSET_RE.search(content_type)
    declaration = DECLARATION_RE.search(data[:8192])
    encodings = [header[1]] if header else []
    if data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        encodings.append("utf-32")
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        encodings.append("utf-16")
    if declaration:
        encodings.append(declaration[1].decode("ascii"))
    for encoding in encodings:
        try:
            return data.decode(encoding).lstrip("\ufeff")
        except (LookupError, UnicodeError):
            continue
    return data.decode("utf-8-sig", errors="replace")


def retry_after(value: str) -> float:
    value = value.strip()
    if not value:
        return 0.0
    if value.isdigit():
        try:
            return min(MAX_RETRY_AFTER, float(value))
        except OverflowError:
            return MAX_RETRY_AFTER
    try:
        delay = parsedate_to_datetime(value).timestamp() - time.time()
        return min(MAX_RETRY_AFTER, max(0.0, delay))
    except (ValueError, OverflowError, TypeError):
        return 0.0


class RouteDeadlineExceeded(requests.Timeout):
    pass


@dataclass
class RouteBudget:
    deadline: float
    attempts: int = 0
    status: int | None = None

    def remaining(self, wait: float = 0) -> float:
        remaining = self.deadline - time.monotonic()
        if remaining <= wait:
            raise RouteDeadlineExceeded("Route deadline exceeded or insufficient time to retry")
        return remaining


class HttpClient:
    """One session per worker, with shared pacing and cooldowns for each domain."""

    def __init__(self, delay: float = 0.35):
        self.delay = delay
        self.local = threading.local()
        self.meta_lock = threading.Lock()
        self.locks: dict[str, threading.Lock] = {}
        self.last_hit: dict[str, float] = {}
        self.retry_at: dict[str, float] = {}

    def _lock_for(self, domain: str) -> threading.Lock:
        with self.meta_lock:
            lock = self.locks.get(domain)
            if lock is None:
                lock = threading.Lock()
                self.locks[domain] = lock
            return lock

    def _wait(self, url: str, budget: RouteBudget) -> None:
        domain = source_base_domain(url)
        with self._lock_for(domain):
            now = time.monotonic()
            next_allowed = max(
                self.last_hit.get(domain, float("-inf")) + self.delay,
                self.retry_at.get(domain, float("-inf")),
            )
            wait = next_allowed - now
            if wait > 0:
                budget.remaining(wait)
                time.sleep(wait)
            self.last_hit[domain] = time.monotonic()
            if self.retry_at.get(domain, float("-inf")) <= next_allowed:
                self.retry_at.pop(domain, None)

    def _record_cooldown(self, url: str, delay: float) -> None:
        if delay <= 0:
            return
        domain = source_base_domain(url)
        with self._lock_for(domain):
            target = time.monotonic() + delay
            if target > self.retry_at.get(domain, 0.0):
                self.retry_at[domain] = target

    def _get(self, url: str, timeout: float, budget: RouteBudget) -> requests.Response:
        if not hasattr(self.local, "session"):
            self.local.session = requests.Session()
            self.local.session.headers.update(
                {
                    "User-Agent": USER_AGENT,
                    "Accept-Encoding": "gzip, deflate",
                }
            )
        for attempt in range(3):
            self._wait(url, budget)
            request_timeout = Timeout(total=min(timeout, budget.remaining()))
            backoff = 2.0**attempt
            try:
                budget.attempts += 1
                budget.status = None
                response = self.local.session.get(
                    url, timeout=request_timeout, allow_redirects=False
                )
            except (
                requests.Timeout,
                requests.ConnectionError,
                requests.exceptions.ChunkedEncodingError,
                requests.exceptions.ContentDecodingError,
            ):
                if attempt == 2:
                    raise
            else:
                budget.status = response.status_code
                if response.status_code not in RETRY_STATUSES or attempt == 2:
                    if response.status_code in RETRY_STATUSES:
                        ra_delay = retry_after(response.headers.get("Retry-After", ""))
                        if ra_delay > 0:
                            self._record_cooldown(url, ra_delay)
                    response.raise_for_status()
                    return response
                ra_delay = retry_after(response.headers.get("Retry-After", ""))
                backoff = min(MAX_RETRY_AFTER, max(backoff, ra_delay))
                if ra_delay > 0:
                    self._record_cooldown(url, ra_delay)
            budget.remaining(backoff)
            time.sleep(backoff)
            # Clear this worker's own cooldown after sleeping it so _wait doesn't double-sleep.
            domain = source_base_domain(url)
            with self._lock_for(domain):
                if self.retry_at.get(domain, 0.0) <= time.monotonic() + backoff:
                    self.retry_at.pop(domain, None)
        raise AssertionError("unreachable")

    def fetch(
        self, url: str, timeout: float = 25, *, budget: RouteBudget | None = None
    ) -> tuple[str, str, str]:
        if budget is None:
            budget = RouteBudget(time.monotonic() + timeout)
        # Pace redirect hops as well as retries, including www aliases.
        for _ in range(11):
            response = self._get(url, timeout, budget)
            if not response.is_redirect:
                content_type = response.headers.get("Content-Type", "")
                return response.url, content_type, decode_body(response.content, content_type)
            url = urljoin(response.url, response.headers["Location"])
        raise requests.TooManyRedirects(url)


fetch = HttpClient().fetch


def xml_name(node: ET.Element) -> str:
    return node.tag.rsplit("}", 1)[-1].lower()


def xml_text(node: ET.Element, *names: str) -> str:
    for name in names:
        for child in node:
            if xml_name(child) == name and child.text:
                return clean_text(child.text)
    return ""


def feed_fallback(body: str) -> Iterable[tuple[str, str, str]]:
    for node in ET.fromstring(body).iter():
        if xml_name(node) not in {"item", "entry"}:
            continue
        for link in node:
            if xml_name(link) == "link" and link.get("rel", "alternate") == "alternate":
                href = link.get("href") or link.text
                if href:
                    yield (
                        href,
                        xml_text(node, "title"),
                        xml_text(node, "pubdate", "published", "updated", "date"),
                    )
                    break


def parse_feed(xml_text: str, route_url: str) -> Iterable[dict[str, str]]:
    # Feedparser must receive bytes, never a string it could interpret as a URL.
    body = xml_text.lstrip("\ufeff \t\r\n")
    try:
        parsed = feedparser.parse(
            body.encode("utf-8"),
            response_headers={
                "content-type": "application/xml; charset=utf-8",
                "content-location": route_url,
            },
        )
        entries = [
            (entry.link, entry.get("title", ""), entry.get("published") or entry.get("updated", ""))
            for entry in parsed.entries
            if entry.get("link")
        ]
    except Exception:  # noqa: BLE001 - malformed feeds can raise inside third-party parsers
        entries = []
    for link, title, published in entries or feed_fallback(body):
        url = normalize_url(link, route_url)
        if url and looks_like_article(url, title, feed=True):
            yield {"url": url, "title": clean_text(title), "published_at": clean_text(published)}


class LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self.next_links: list[str] = []
        self._href: str | None = None
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag not in {"a", "link"}:
            return
        attributes = dict(attrs)
        href = attributes.get("href")
        if href and "next" in (attributes.get("rel") or "").lower().split():
            self.next_links.append(href)
            href = None
        if tag == "a":
            self._href = href
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._href:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href:
            self.links.append((self._href, clean_text(" ".join(self._parts))))
            self._href = None


def parse_html(
    html: str, route_url: str, route_domain: str, pages: list[str] | None = None
) -> Iterable[dict[str, str]]:
    parser = LinkParser()
    parser.feed(html)
    if pages is not None:
        for href in parser.next_links:
            url = normalize_url(href, route_url)
            if url and source_base_domain(url) == route_domain:
                pages.append(url)
    path = urlparse(route_url).path.rstrip("/")
    for href, title in parser.links:
        url = normalize_url(href, route_url)
        if not url or source_base_domain(url) != route_domain:
            continue
        parsed = urlparse(url)
        if parsed.path.rstrip("/") == path:
            if pages is not None and "page" in dict(parse_qsl(parsed.query)):
                pages.append(url)
            continue
        if looks_like_article(url, title):
            yield {"url": url, "title": title, "published_at": ""}


def walk_json_links(value: Any, route_url: str, route_domain: str) -> Iterable[dict[str, str]]:
    if isinstance(value, dict):
        possible_url = (
            value.get("url") or value.get("link") or value.get("path") or value.get("href")
        )
        title = clean_text(str(value.get("title") or value.get("label") or value.get("name") or ""))
        if isinstance(possible_url, str):
            normalized = normalize_url(possible_url, route_url)
            if (
                normalized
                and source_base_domain(normalized) == route_domain
                and looks_like_article(normalized, title)
            ):
                yield {
                    "url": normalized,
                    "title": title,
                    "published_at": clean_text(
                        str(value.get("created") or value.get("date") or "")
                    ),
                }
        for child in value.values():
            yield from walk_json_links(child, route_url, route_domain)
    elif isinstance(value, list):
        for child in value:
            yield from walk_json_links(child, route_url, route_domain)


def vportal_api_candidates(route_url: str) -> list[str]:
    parsed = urlparse(route_url)
    if "/otsing" not in parsed.path:
        return []
    query = parse_qsl(parsed.query, keep_blank_values=True)
    if "_format" not in dict(query):
        query.append(("_format", "json"))
    return [urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", urlencode(query), ""))]


def sitemap_entries(body: str, base: str) -> Iterable[dict[str, str]]:
    # Release processed nodes so large urlsets don't also require a full XML tree.
    events = ET.iterparse(io.StringIO(body), events=("start", "end"))
    _, root = next(events)
    if xml_name(root) not in {"urlset", "sitemapindex"}:
        raise ValueError("Expected sitemapindex or urlset")
    for event, node in events:
        if event != "end" or xml_name(node) not in {"url", "sitemap"}:
            continue
        url = normalize_url(xml_text(node, "loc"), base)
        if url:
            yield {"url": url, "published_at": xml_text(node, "lastmod")}
        root.clear()


def lastmod_timestamp(value: str | None) -> float:
    if value:
        try:
            date = datetime.fromisoformat(value)
            if not date.tzinfo:
                date = date.replace(tzinfo=UTC)
            return date.timestamp()
        except ValueError:
            pass
    return float("-inf")


def row_recency_timestamp(row: dict[str, Any]) -> float:
    return max(
        lastmod_timestamp(row.get("discovered_published_at")),
        lastmod_timestamp(row.get("discovered_modified_at")),
    )


def _is_feed_row(row: dict[str, Any]) -> bool:
    route_url = row.get("route_url") or ""
    return bool(
        row.get("route_type") in {"rss", "atom"}
        or row.get("discovery_method") == "rss_feed"
        or re.search(r"(rss|feed|atom)", route_url, re.IGNORECASE)
    )


def _row_feed_urls(row: dict[str, Any]) -> list[str]:
    urls = list(row.get("feed_urls") or [])
    if _is_feed_row(row) and row.get("route_url"):
        urls.append(row["route_url"])
    return list(dict.fromkeys(u for u in urls if u))


def merge_row(rows: dict[str, dict[str, Any]], row: dict[str, Any]) -> None:
    key = canonical_key(row["url"])
    incoming_feeds = _row_feed_urls(row)
    if key not in rows:
        row.setdefault("discovered_modified_at", None)
        if incoming_feeds:
            row["feed_urls"] = incoming_feeds
        rows[key] = row
        return
    existing = rows[key]
    existing.setdefault("discovered_modified_at", None)
    if existing["url"].startswith("http:") and row["url"].startswith("https:"):
        existing["url"] = row["url"]
    merged_feeds = list(dict.fromkeys([*_row_feed_urls(existing), *incoming_feeds]))
    if merged_feeds:
        existing["feed_urls"] = merged_feeds
    existing_is_sitemap = existing.get("discovery_method") in {
        "xml_sitemap",
        "source_discovery_latest_items",
    }
    incoming_is_feed = _is_feed_row(row)
    # Prefer real feed/listing titles and publication dates over sitemap defaults.
    if row.get("discovered_title") and (
        not existing.get("discovered_title")
        or (existing_is_sitemap and incoming_is_feed)
    ):
        existing["discovered_title"] = row["discovered_title"]
    if row.get("discovered_published_at") and (
        not existing.get("discovered_published_at")
        or (existing_is_sitemap and incoming_is_feed)
    ):
        existing["discovered_published_at"] = row["discovered_published_at"]
    if not existing.get("discovered_language") and row.get("discovered_language"):
        existing["discovered_language"] = row["discovered_language"]
    if lastmod_timestamp(row.get("discovered_modified_at")) > lastmod_timestamp(
        existing.get("discovered_modified_at")
    ):
        existing["discovered_modified_at"] = row["discovered_modified_at"]


def newest_rows(
    rows: dict[str, dict[str, Any]], limit: int, field: str | None = None
) -> dict[str, dict[str, Any]]:
    if field is None:
        ordered = sorted(
            rows.items(), key=lambda pair: row_recency_timestamp(pair[1]), reverse=True
        )
    else:
        ordered = sorted(
            rows.items(), key=lambda pair: lastmod_timestamp(pair[1].get(field)), reverse=True
        )
    return dict(ordered[: limit or None])


def listing_items(
    body: str, content_type: str, url: str, is_feed: bool, pages: list[str]
) -> tuple[str, Iterable[dict[str, str]]]:
    domain = source_base_domain(url)
    if "json" in content_type or body.lstrip().startswith(("{", "[")):
        method = "vportal_search_api" if "/otsing" in url else "json_api"
        return method, walk_json_links(json.loads(body), url, domain)
    if is_feed or FEED_RE.search(body) or ("xml" in content_type and "html" not in content_type):
        return "rss_feed", parse_feed(body, url)
    return "html_listing_links", parse_html(body, url, domain, pages)


def child_sitemaps(
    entries: Iterable[dict[str, str]], domain: str, visited: set[str], limit: int
) -> list[str]:
    # Prefer newer lastmod dates and, on ties/missing dates, later sitemap pages
    # (matching Stage 1 and Drupal simple_sitemap pagination where newest is last).
    children: dict[str, tuple[int, dict[str, str]]] = {}
    if limit <= 0:
        return []

    def trim(items: dict[str, tuple[int, dict[str, str]]]) -> dict[str, tuple[int, dict[str, str]]]:
        ordered = sorted(
            items.items(),
            key=lambda pair: (lastmod_timestamp(pair[1][1]["published_at"]), pair[1][0]),
            reverse=True,
        )
        return dict(ordered[:limit])

    for index, item in enumerate(entries):
        url = item["url"]
        key = canonical_key(url)
        if source_base_domain(url) != domain or key in visited:
            continue
        prev = children.get(key)
        if prev is None or (
            lastmod_timestamp(item["published_at"]),
            index,
        ) > (lastmod_timestamp(prev[1]["published_at"]), prev[0]):
            children[key] = (index, item)
        if len(children) >= 2 * limit:
            children = trim(children)
    return [pair[1]["url"] for pair in trim(children).values()]


def discover_route(
    ctx: RouteContext,
    timeout: int,
    *,
    max_pages: int = 5,
    max_sitemaps_per_route: int = 20,
    max_urls_per_route: int = 500,
    client: HttpClient | None = None,
    route_timeout: int = 35,
) -> Iterable[dict[str, Any]]:
    route_domain = source_base_domain(ctx.route_url)
    route_kinds = {ctx.route_type, ctx.route.get("access_method")}
    is_feed = bool(route_kinds & {"rss", "atom"})
    is_sitemap = "sitemap" in route_kinds
    rows: dict[str, dict[str, Any]] = {}

    def add(item: dict[str, str], method: str) -> None:
        is_sitemap_item = method == "xml_sitemap"
        published = None if is_sitemap_item else (item.get("published_at") or None)
        modified = (
            (item.get("modified_at") or item.get("published_at") or None)
            if is_sitemap_item
            else (item.get("modified_at") or None)
        )
        row: dict[str, Any] = {
            "url": item["url"],
            "source_domain": ctx.source_domain,
            "source_name": ctx.source_name,
            "route_url": ctx.route_url,
            "route_type": ctx.route_type,
            "discovered_title": item.get("title") or None,
            "discovered_published_at": published,
            "discovered_modified_at": modified,
            "discovered_language": infer_language(item["url"], ctx.route_url),
            "discovered_at": now_iso(),
            "discovery_method": method,
        }
        if is_feed or method == "rss_feed":
            row["feed_urls"] = [ctx.route_url]
        merge_row(rows, row)

    get = client.fetch if client else fetch
    started = time.monotonic()
    budget = RouteBudget(started + route_timeout)
    pending = deque([(ctx.route_url, "primary")])
    if not is_sitemap and not is_feed:
        pending.extend((url, "probe") for url in vportal_api_candidates(ctx.route_url))
    visited: set[str] = set()
    pages_left = max_pages - 1
    maps_left = max_sitemaps_per_route - 1
    primary_ok = False
    while pending:
        candidate, kind = pending.popleft()
        key = canonical_key(normalize_url(candidate) or candidate)
        if key in visited:
            continue
        if kind == "page":
            if pages_left <= 0:
                continue
            pages_left -= 1
        if kind == "sitemap":
            if maps_left <= 0:
                continue
            maps_left -= 1
        visited.add(key)
        budget.status = None
        try:
            final_url, content_type, body = get(
                candidate, timeout=min(timeout, budget.remaining()), budget=budget
            )
            budget.remaining()
            if source_base_domain(final_url) != route_domain or (
                urlparse(final_url).path in {"", "/"}
                and urlparse(ctx.route_url).path not in {"", "/"}
            ):
                raise ValueError(f"stale redirect to {final_url}")
            visited.add(canonical_key(normalize_url(final_url) or final_url))
            content_type = content_type.lower()
            sitemap = SITEMAP_RE.search(body)
            if sitemap or is_sitemap:
                is_sitemap = True
                entries = sitemap_entries(body, final_url)
                if sitemap and sitemap[1].lower() == "sitemapindex":
                    children = child_sitemaps(entries, route_domain, visited, maps_left)
                    pending.extendleft((url, "sitemap") for url in reversed(children))
                else:
                    for item in entries:
                        if source_base_domain(item["url"]) != route_domain:
                            continue
                        if looks_like_article(item["url"]):
                            add(item, "xml_sitemap")
                            # A later entry can be newer. Keep a bounded, stable top N.
                            if max_urls_per_route and len(rows) >= 2 * max_urls_per_route:
                                rows = newest_rows(rows, max_urls_per_route)
            else:
                pages: list[str] = []
                method, items = listing_items(body, content_type, final_url, is_feed, pages)
                if method == "rss_feed":
                    is_feed = True
                for item in items:
                    add(item, method)
                    if max_urls_per_route and len(rows) >= max_urls_per_route:
                        break
                pending.extendleft((url, "page") for url in reversed(pages))
            if kind == "primary":
                primary_ok = True
        except Exception as exc:  # noqa: BLE001 - isolate route errors so batch finishes
            elapsed = time.monotonic() - started
            expired = isinstance(exc, RouteDeadlineExceeded) or elapsed >= route_timeout
            if expired or kind != "probe" or not primary_ok:
                yield {
                    "_error": str(exc) or type(exc).__name__,
                    "_candidate": candidate,
                    "duration_seconds": round(elapsed, 3),
                    "status": budget.status,
                    "attempts": budget.attempts,
                }
            if expired:
                break
        if not is_sitemap and max_urls_per_route and len(rows) >= max_urls_per_route:
            break

    # Merge Stage 1 samples BEFORE final sitemap recency ranking and truncation.
    for latest in ctx.route.get("latest_items") or []:
        url = normalize_url(latest.get("url"), ctx.route_url)
        if not url or (not is_feed and source_base_domain(url) != route_domain):
            continue
        title = clean_text(latest.get("title") or latest.get("anchor_text"))
        if not looks_like_article(url, title, feed=is_feed):
            continue
        if (
            not is_sitemap
            and max_urls_per_route
            and len(rows) >= max_urls_per_route
            and canonical_key(url) not in rows
        ):
            continue
        latest_pub = clean_text(latest.get("published_at"))
        latest_mod = clean_text(latest.get("modified_at"))
        if is_sitemap and latest_pub and not latest_mod:
            latest_mod, latest_pub = latest_pub, ""
        add(
            {
                "url": url,
                "title": title,
                "published_at": latest_pub,
                "modified_at": latest_mod,
            },
            "source_discovery_latest_items",
        )
    if is_sitemap:
        rows = newest_rows(rows, max_urls_per_route)
    yield from rows.values()


def iter_route_contexts(data: dict[str, Any]) -> Iterable[RouteContext]:
    for source in data.get("sources", []):
        organization = source.get("organization") or {}
        for route in source.get("articles_news_routes", []):
            yield RouteContext(
                source_domain=source.get("domain") or source_base_domain(source.get("website", "")),
                source_name=organization.get("name") or source.get("domain") or "",
                route_url=route["url"],
                route_type=route.get("route_type") or route.get("access_method") or "html",
                source=source,
                route=route,
            )


def extract_routes(
    contexts: Iterable[RouteContext],
    *,
    workers: int,
    delay: float,
    timeout: int,
    max_pages: int,
    max_sitemaps_per_route: int,
    max_urls_per_route: int,
    route_timeout: int = 35,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    client = HttpClient(delay)
    routes = list(contexts)
    groups: dict[str, list[int]] = defaultdict(list)
    for index, ctx in enumerate(routes):
        groups[source_base_domain(ctx.route_url)].append(index)

    def discover_domain(indices: list[int]) -> dict[int, list[dict[str, Any]]]:
        return {
            index: list(
                discover_route(
                    routes[index],
                    timeout,
                    client=client,
                    route_timeout=route_timeout,
                    max_pages=max_pages,
                    max_sitemaps_per_route=max_sitemaps_per_route,
                    max_urls_per_route=max_urls_per_route,
                )
            )
            for index in indices
        }

    results = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for batch in pool.map(discover_domain, groups.values()):
            results.update(batch)

    rows: dict[str, dict[str, Any]] = {}
    errors: list[dict[str, Any]] = []
    for index, ctx in enumerate(routes):
        for item in results[index]:
            if "_error" in item:
                errors.append(
                    {
                        "route_url": ctx.route_url,
                        "source_domain": ctx.source_domain,
                        "error_type": "route_discovery_failed",
                        "message": item["_error"],
                        "candidate_url": item.get("_candidate"),
                        "duration_seconds": item["duration_seconds"],
                        "status": item["status"],
                        "attempts": item["attempts"],
                        "retrieved_at": now_iso(),
                    }
                )
            else:
                merge_row(rows, item)
    return list(rows.values()), errors


def select_diverse_rows(
    rows: list[dict[str, Any]],
    limit: int | None = None,
    limit_per_source: int | None = None,
) -> list[dict[str, Any]]:
    """Round-robin selection across sources so one outlet never dominates limited output."""
    if limit is None and limit_per_source is None:
        return rows
    queues: dict[str, deque[dict[str, Any]]] = {}
    for row in rows:
        key = row.get("source_domain") or source_base_domain(row["url"])
        queues.setdefault(key, deque()).append(row)
    selected: list[dict[str, Any]] = []
    counts: dict[str, int] = {key: 0 for key in queues}
    active = list(queues)
    while active and (limit is None or len(selected) < limit):
        next_active: list[str] = []
        for key in active:
            if limit is not None and len(selected) >= limit:
                break
            if limit_per_source is not None and counts[key] >= limit_per_source:
                continue
            queue = queues[key]
            if not queue:
                continue
            selected.append(queue.popleft())
            counts[key] += 1
            if queue and (
                limit_per_source is None or counts[key] < limit_per_source
            ):
                next_active.append(key)
        active = next_active
    return selected


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract article/news URLs from discovered public-sector routes."
    )
    parser.add_argument("--sources", default="finding-sources/public_sector_sources.json")
    parser.add_argument("--output", default="extracting-urls/news_urls.json")
    parser.add_argument("--errors", default="extracting-urls/errors.json")
    parser.add_argument("--timeout", type=int, default=25)
    parser.add_argument(
        "--route-timeout", type=int, default=35,
        help="Total seconds per Stage 2 route, including retries and pagination.",
    )
    parser.add_argument("--delay", type=float, default=0.35)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--max-pages", type=int, default=5)
    parser.add_argument("--max-sitemaps-per-route", type=int, default=20)
    parser.add_argument("--max-urls-per-route", type=int, default=500, help="0 for unlimited")
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Maximum number of unique article URLs to write (round-robin across sources).",
    )
    parser.add_argument(
        "--limit-per-source",
        type=int,
        default=None,
        help="Maximum number of unique article URLs to write for each source.",
    )
    args = parser.parse_args()
    if min(
        args.workers, args.max_pages, args.max_sitemaps_per_route, args.timeout, args.route_timeout
    ) < 1:
        parser.error("workers, page/sitemap limits and timeout must be positive")
    if args.delay < 0 or args.max_urls_per_route < 0:
        parser.error("delay and URL limit must be non-negative")
    if args.limit is not None and args.limit < 0:
        parser.error("--limit must be non-negative")
    if args.limit_per_source is not None and args.limit_per_source < 0:
        parser.error("--limit-per-source must be non-negative")

    data = json.loads(Path(args.sources).read_text(encoding="utf-8"))
    rows, errors = extract_routes(
        iter_route_contexts(data),
        workers=args.workers,
        timeout=args.timeout,
        route_timeout=args.route_timeout,
        delay=args.delay,
        max_pages=args.max_pages,
        max_sitemaps_per_route=args.max_sitemaps_per_route,
        max_urls_per_route=args.max_urls_per_route,
    )
    rows = select_diverse_rows(rows, args.limit, args.limit_per_source)
    for path, records in ((Path(args.output), rows), (Path(args.errors), errors)):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {len(rows)} article URLs to {args.output}")
    print(f"Wrote {len(errors)} errors to {args.errors}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
