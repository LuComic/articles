from __future__ import annotations

import hashlib
import re
import sys
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import unquote, urljoin, urlparse, urlunparse

import feedparser
from bs4 import BeautifulSoup
from ps_models import BAD_DOMAINS, KEYWORDS, LatestItem

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline_url_rules import (  # noqa: E402
    ARTICLE_SECTION_SET as ARTICLE_SECTIONS,
    CATEGORY_SLUGS,
    NON_ARTICLE_SLUGS,
    is_homepage_path,
    looks_like_article_url,
)

LOGIN_FORM_ACTION = re.compile(
    r"/(?:login|log-in|signin|sign-in|sso|auth|oauth2?|sisselogimine)(?:/|$)", re.I
)


def is_feed_path(url: str) -> bool:
    path = urlparse(url).path.lower().rstrip("/")
    return "sitemap" not in path and (
        bool(re.search(r"/(rss|feed|atom)(/|$)", path))
        or path.endswith((".rss", ".atom", ".xml"))
    )


class PageParser:
    def __init__(self) -> None:
        self.links: List[Tuple[str, str]] = []
        self.feed_links: List[str] = []
        self.title = ""
        self.heading = ""
        self.main_text = ""
        self.visible_text = ""
        self.has_login_form = False

    def feed(self, html: str) -> None:
        soup = BeautifulSoup(html, "lxml")
        for link in soup.find_all("link", href=True):
            href = str(link["href"])
            typ = str(link.get("type", "")).lower().split(";")[0].strip()
            if "sitemap" in href.lower():
                continue
            if (
                "rss" in typ
                or "atom" in typ
                or typ in ("application/xml", "text/xml")
                or is_feed_path(href)
            ):
                self.feed_links.append(href)
        self.title = soup.title.get_text(" ", strip=True) if soup.title else ""
        for tag in soup.select(
            "script, style, template, noscript, [hidden], [aria-hidden=true]"
        ):
            tag.decompose()
        self.links = [
            (str(a["href"]), a.get_text(" ", strip=True))
            for a in soup.find_all("a", href=True)
        ]
        heading = soup.find("h1")
        for tag in soup.select("nav, footer, [role=navigation], body > header"):
            if not tag.find("h1"):
                tag.decompose()
        main = soup.select_one("main, [role=main]") or soup.body or soup
        heading = main.find("h1") or heading
        self.heading = heading.get_text(" ", strip=True) if heading else ""
        self.has_login_form = bool(
            main.select_one('input[type="password" i]')
            or any(
                LOGIN_FORM_ACTION.search(str(form.get("action") or ""))
                for form in main.find_all("form")
            )
        )
        self.visible_text = (
            f"{self.title} {self.heading} {main.get_text(' ', strip=True)}".strip()
        )
        # A standalone link/button is not evidence that reading requires login.
        for control in main.select("a, button"):
            control.decompose()
        self.main_text = " ".join(main.get_text(" ", strip=True).split())


def content_signature(text: str) -> str:
    normalized = " ".join(text.lower().split())[:5000]
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def normalize_url(url: str, base: Optional[str] = None) -> Optional[str]:
    if not url:
        return None
    try:
        url = urljoin(base, url.strip()) if base else url.strip()
        parsed = urlparse(url)
    except ValueError:
        return None
    host = parsed.netloc.lower()
    if parsed.scheme not in ("http", "https") or not host or "@" in host:
        return None
    if any(host == bad or host.endswith("." + bad) for bad in BAD_DOMAINS):
        return None
    return urlunparse(
        (parsed.scheme, host, parsed.path.rstrip("/") or "/", "", parsed.query, "")
    )


def domain(url: str) -> str:
    return urlparse(url).netloc.lower().removeprefix("www.")


def base_url(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}"


def canonical_url(url: str, source_base: str) -> Optional[str]:
    """Resolve same-site links onto the canonical hostname, preferring HTTPS."""
    normalized = normalize_url(url, source_base)
    if not normalized or domain(normalized) != domain(source_base):
        return None
    parsed, origin = urlparse(normalized), urlparse(source_base)
    scheme = "https" if "https" in (origin.scheme, parsed.scheme) else "http"
    return parsed._replace(scheme=scheme, netloc=origin.netloc).geturl()


def classify_route(url: str, title: str = "", anchor_text: str = "") -> str:
    method = access_method(url, 200)
    if method in {"sitemap", "rss", "atom"}:
        return method
    if method == "api_public":
        return "api"
    value = unquote(f"{url} {title} {anchor_text}").lower()
    rules = [
        ("press_releases", ["pressiteade", "pressiteated", "press release", "press"]),
        ("news", ["uudised", "uudis", "news", "aktuaalne", "artiklid"]),
        (
            "public_notices",
            [
                "teated",
                "teadaanded",
                "uriotsing",
                "notices",
                "announcements",
                "ametlikud",
            ],
        ),
        ("procurement", ["hanked", "riigihanked", "procurement", "tenders"]),
        ("documents", ["dokumendiregister", "dokumendid", "documents"]),
        ("consultations", ["kaasamine", "consultation", "avalikud arutelud"]),
        ("planning", ["planeeringud", "planning"]),
        ("grants", ["toetused", "grants"]),
        ("contact", ["kontakt", "contact"]),
    ]
    for route_type, keywords in rules:
        if any(keyword in value for keyword in keywords):
            return route_type
    return "unknown"


def access_method(url: str, status: Optional[int]) -> str:
    path = urlparse(url).path.lower()
    if "sitemap" in path:
        return "sitemap"
    if is_feed_path(url):
        return "atom" if "atom" in path else "rss"
    if re.search(r"/(api|jsonapi|wp-json|graphql)(/|$)", path):
        if status == 200:
            return "api_public"
        if status in (401, 403):
            return "api_restricted"
        return "unknown"
    if "robots.txt" in path:
        return "robots"
    return "html"


def keyword_hits(*values: str) -> List[str]:
    combined = " ".join(values).lower()
    return [keyword for keyword in KEYWORDS if keyword in combined][:10]


def looks_like_article_item(url: str, text: str = "", *, feed: bool = False) -> bool:
    return looks_like_article_url(url, text, feed=feed)


def extract_html_items(
    html: str | PageParser, route_url: str, limit: int = 8
) -> List[LatestItem]:
    parser = parse_page(html) if isinstance(html, str) else html
    items: List[LatestItem] = []
    route_norm = normalize_url(route_url) or route_url
    seen = {route_norm}
    for href, text in parser.links:
        absolute = canonical_url(href, route_url)
        if (
            not absolute
            or absolute in seen
            or not looks_like_article_item(absolute, text)
        ):
            continue
        seen.add(absolute)
        items.append(LatestItem(title=text[:180], url=absolute))
        if len(items) >= limit:
            break
    return items


def _xml_bytes(xml_data: str | bytes) -> bytes:
    if isinstance(xml_data, bytes):
        raw = xml_data.lstrip(b"\xef\xbb\xbf \t\r\n")
        head = raw[:512].decode("ascii", errors="ignore")
        match = re.search(
            r"""<\?xml\b[^>]*?\bencoding\s*=\s*["']([\w.:-]+)["']""", head, re.I
        )
        if match:
            enc = match.group(1)
            try:
                text = raw.decode(enc)
                text = re.sub(
                    r"""(<\?xml\b[^>]*?)\s+encoding\s*=\s*["'][^"']+["']""",
                    r"\1",
                    text,
                    count=1,
                    flags=re.I,
                )
                return text.encode("utf-8")
            except (LookupError, UnicodeDecodeError):
                pass
        return raw
    text = xml_data.lstrip("\ufeff \t\r\n")
    # Strip any legacy XML encoding declaration once text is already decoded to str.
    text = re.sub(
        r"""(<\?xml\b[^>]*?)\s+encoding\s*=\s*["'][^"']+["']""",
        r"\1",
        text,
        count=1,
        flags=re.I,
    )
    return text.encode("utf-8")


def extract_feed_items(xml_data: str | bytes, limit: int = 8) -> List[LatestItem]:
    raw_bytes = _xml_bytes(xml_data)
    items: List[LatestItem] = []
    try:
        entries = feedparser.parse(BytesIO(raw_bytes)).entries
    except Exception:
        entries = []
    for entry in entries:
        title, link = entry.get("title", ""), entry.get("link", "")
        if title and link:
            items.append(
                LatestItem(
                    title[:180],
                    link,
                    entry.get("published") or entry.get("updated", ""),
                )
            )
        if len(items) >= limit:
            break
    if items:
        return items
    try:
        root = ET.fromstring(raw_bytes)
    except (ET.ParseError, ValueError):
        return []
    for node in root.iter():
        if node.tag.rsplit("}", 1)[-1] not in ("item", "entry"):
            continue
        title = node.findtext("{*}title", "").strip()
        link = node.find("{*}link")
        if not title or link is None:
            continue
        href = (link.get("href") or link.text or "").strip()
        published = next(
            (
                node.findtext("{*}" + tag)
                for tag in ("pubDate", "published", "updated", "date")
                if node.find("{*}" + tag) is not None
            ),
            "",
        )
        if href:
            items.append(LatestItem(title[:180], href, (published or "").strip()))
        if len(items) >= limit:
            break
    return items


def parse_sitemap_xml(xml_data: str | bytes) -> tuple[str, list[tuple[str, str]]]:
    """Return root kind and its direct (loc, lastmod) entries, ignoring extensions."""
    try:
        root = ET.fromstring(_xml_bytes(xml_data))
    except (ET.ParseError, ValueError):
        return "", []
    kind = root.tag.rsplit("}", 1)[-1]
    child = {"sitemapindex": "sitemap", "urlset": "url"}.get(kind)
    if not child:
        return "", []
    entries = []
    for node in root.findall("{*}" + child):
        loc = node.findtext("{*}loc", "").strip()
        if loc:
            entries.append((loc, node.findtext("{*}lastmod", "").strip()))
    return kind, entries


def parse_page(html: str) -> PageParser:
    parser = PageParser()
    parser.feed(html)
    return parser
