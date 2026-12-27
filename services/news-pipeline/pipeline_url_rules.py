"""Shared URL normalization, canonical matching, and article classification rules.

Used by Stage 1 (finding-sources) and Stage 2 (extracting-urls) so both stages
agree on valid Estonian public-sector article URLs, archive/category paths,
language hints, and canonical deduplication keys.
"""

from __future__ import annotations

import re
from html import unescape
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlparse, urlunparse

ARTICLE_SECTIONS = (
    "uudised",
    "uudis",
    "news",
    "pressiteated",
    "pressiteade",
    "press-release",
    "press-releases",
    "press",
    "teated",
    "teadaanded",
    "aktuaalne",
    "artiklid",
    "lugu",
    "uudised-ja-teated",
    "uudised-ja-pressiteated",
)
ARTICLE_SECTION_SET = frozenset(ARTICLE_SECTIONS)
LANGUAGES = frozenset({"et", "en", "ru", "uk"})

CATEGORY_SLUGS = frozenset(
    {
        "liiklusinfo",
        "oopaevainfo",
        "ööpäevainfo",
        "arhiiv",
        "archive",
        "archives",
        "koned",
        "kõned",
        "statistika",
        "lobistidega-kohtumised",
        "pressiinfo",
        "galerii",
        "meediale",
        "meedia",
        "sündmused",
        "sundmused",
        "kategooria",
        "category",
    }
)

NON_ARTICLE_SLUGS = frozenset(
    {
        "liitu-uudiskirjaga",
        "kontakt",
        "kontaktid",
        "contact",
        "pressikontakt",
        "pressikontaktid",
        "privaatsus",
        "privacy",
        "praktika",
        "toole",
        "tööle",
        "organisatsioon",
        "ministeeriumist",
        "isikuandmete-kaitse",
        "otsing",
        "search",
        "sitemap",
        "sitemap.xml",
        "rss",
        "rss.xml",
        "feed",
        "atom",
        "atom.xml",
        "index",
        "index.html",
        "index.php",
        "page",
        "kogemuslood",
        "koik-postitused",
        "meie_uudised",
        "soprade_uudised",
        "rss-voog",
    }
)

LISTING_ENDINGS = ARTICLE_SECTION_SET | LANGUAGES | CATEGORY_SLUGS | NON_ARTICLE_SLUGS

SKIP_EXTENSIONS = (
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".zip",
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".svg",
    ".webp",
    ".mp3",
    ".mp4",
    ".ppt",
    ".pptx",
    ".css",
    ".js",
)
NON_ARTICLE_EXTENSIONS = SKIP_EXTENSIONS + (".xml", ".rss", ".atom")

TRACKING_PARAMS = frozenset({"fbclid", "gclid", "mc_cid", "mc_eid", "_ga"})
QUERY_ARTICLE_PARAMS = frozenset({"p", "id", "news_id", "article_id", "nid", "uudis"})

ARTICLE_PATH_RE = re.compile(
    r"/(?:" + "|".join(re.escape(s) for s in ARTICLE_SECTIONS) + r")/.+",
    re.IGNORECASE,
)
DATED_PATH_RE = re.compile(
    r"/(?:19|20)\d{2}(?:/\d{1,2}/.+|-\d{1,2}-\d{1,2}(?:[-/].*)?$)"
)
NODE_ID_PATH_RE = re.compile(r"/(?:node|artikkel|uudis|news)/\d+$", re.IGNORECASE)


def source_base_domain(url: str) -> str:
    return urlparse(url).netloc.lower().removeprefix("www.")


def strip_tracking_query(query: str) -> str:
    if not query:
        return ""
    pairs = [
        (key, value)
        for key, value in parse_qsl(query, keep_blank_values=True)
        if key.lower() not in TRACKING_PARAMS and not key.lower().startswith("utm_")
    ]
    return urlencode(sorted(pairs))


def normalize_http_url(
    url: str | None,
    base: str | None = None,
    *,
    skip_extensions: bool = True,
    strip_tracking: bool = True,
) -> str | None:
    if not url or not url.strip():
        return None
    try:
        absolute = urljoin(base, url.strip()) if base else url.strip()
        parsed = urlparse(absolute)
    except ValueError:
        return None
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
    ):
        return None
    path = parsed.path.rstrip("/") or "/"
    if skip_extensions and unquote(path).lower().endswith(SKIP_EXTENSIONS):
        return None
    query = strip_tracking_query(parsed.query) if strip_tracking else parsed.query
    return urlunparse((parsed.scheme, parsed.netloc.lower(), path, "", query, ""))


def canonical_match_url(url: str) -> str:
    """Canonical URL key shared across Stage 1, Stage 2, and Stage 3."""
    normalized = normalize_http_url(url, skip_extensions=False, strip_tracking=True)
    if not normalized:
        return re.sub(r"/+$", "", url.split("#", 1)[0])
    parsed = urlparse(normalized)
    host = parsed.netloc.lower().removeprefix("www.")
    return urlunparse(("https", host, parsed.path, "", parsed.query, ""))


def infer_language(url: str, route_url: str = "") -> str | None:
    for candidate in (url, route_url):
        if not candidate:
            continue
        prefix = urlparse(candidate).path.strip("/").split("/", 1)[0].lower()
        if prefix in LANGUAGES:
            return prefix
    return None


def is_homepage_path(url: str) -> bool:
    path = unquote(urlparse(url).path).strip("/").lower()
    return not path or path in LANGUAGES


def _domain_excludes_article(host: str, path: str, text: str) -> bool:
    path = re.sub(r"^/(?:et|en|ru|uk)(?=/)", "", path)
    if host == "eestipank.ee":
        return path.startswith(("/kalender/", "/publikatsioonid/"))
    if host == "tkmgrupp.ee":
        return path.startswith(("/investorile/uldkoosolek-", "/investorile/üldkoosolek-"))
    if host == "eis.ee":
        return path.startswith("/eis-strateegia-")
    if host == "pangaliit.ee":
        return path.startswith("/finantskirjaoskus/")
    if host not in {"koda.ee", "stat.ee"}:
        return False

    title = " ".join(unescape(text or "").replace("\xad", "").casefold().split())
    if host == "koda.ee":
        return path in {"/uudised/podcast", "/node/3561"} or title == "otsing liikmeskonnast"
    if not path.startswith("/uudised/"):
        return False
    role = r"(?:andmeanal(?:uu|üü)tik|teenusejuht)"
    return bool(
        re.search(rf"(?:^|[-/]){role}(?:-\d+)?$", path)
        or re.fullmatch(rf"(?:\w+ )*{role}[!.]?", title)
        or re.search(
            r"\b(?:tule statistikaametisse|ootab liituma|ootame (?:sind )?liituma|"
            r"otsime (?:oma )?(?:meeskonda|tiimi)|tule (?:meile )?tööle|tööpakkumine)\b",
            title,
        )
    )


def looks_like_article_url(url: str, text: str = "", *, feed: bool = False) -> bool:
    parsed = urlparse(url)
    path = unquote(parsed.path).lower().rstrip("/")
    if path.endswith(NON_ARTICLE_EXTENSIONS):
        return False
    parts = [part for part in path.split("/") if part]
    slug = parts[-1] if parts else ""
    if re.search(r"/taxonomy/term/\d+$|/support/categor(?:y|ies)(?:/|$)", path):
        return False
    host = (parsed.hostname or "").rstrip(".").removeprefix("www.")
    if _domain_excludes_article(host, path, text):
        return False
    if not slug:
        if feed and parsed.query:
            params = {
                k.lower(): v
                for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            }
            return any(params.get(key) for key in QUERY_ARTICLE_PARAMS)
        return False
    if slug in LISTING_ENDINGS:
        return False
    if re.search(r"/(?:page|category|kategooria|tag|arhiiv|archive)/[^/]+$", path):
        return False
    if re.search(r"/(?:19|20)\d{2}(?:/\d{1,2}){0,2}$", path):
        return False
    if feed:
        return True
    if NODE_ID_PATH_RE.search(path) or DATED_PATH_RE.search(path):
        return True
    if re.search(r"/(?:\d+|[^/]+[-_]\d{3,})$", path):
        return True
    return bool(ARTICLE_SECTION_SET.intersection(parts[:-1]))
