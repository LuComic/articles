from __future__ import annotations

import gzip
import hashlib
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional, Set, Tuple
from urllib.parse import unquote, urljoin, urlparse

import requests
from ps_http import HttpClient
from ps_models import (
    ARTICLE_ROUTE_TYPES,
    CMS_PATHS,
    CURATED_PUBLIC_SECTOR_SOURCES,
    INVALID_CONTENT_TYPES,
    KEYWORDS,
    KNOWN_PATHS,
    SCRIPT_VERSION,
    SITEMAP_PATHS,
    SOFT_404_PATTERNS,
    Config,
    LatestItem,
    OrganizationCandidate,
    RouteCandidate,
    SourceRecord,
)
from ps_parsing import (
    ARTICLE_SECTIONS,
    CATEGORY_SLUGS,
    access_method,
    base_url,
    canonical_url,
    classify_route,
    content_signature,
    domain,
    extract_feed_items,
    extract_html_items,
    is_feed_path,
    is_homepage_path,
    keyword_hits,
    looks_like_article_item,
    normalize_url,
    parse_page,
    parse_sitemap_xml,
)

RIHA_EXCLUDED_DOMAINS = {"webware.ee", "mnt.ee", "maaamet.ee", "riha.ee"}
MAX_SITEMAP_CHILDREN = 3
LOGIN_PATH = re.compile(
    r"/(?:login|log-in|signin|sign-in|sso|auth|oauth2?|sisselogimine)(?:/|$)", re.I
)
LOGIN_GATE = re.compile(
    r"^(?:logi(?:ge)? sisse|sisselogimine|login|log in|sign in|authentication required)\b"
    r"|(?:palun logi(?:ge)? sisse|sisselogimine on nõutav|peate sisse logima|please (?:log|sign) in|login required)\b",
    re.I,
)
PAYWALL_GATE = re.compile(
    r"^(?:paywall|subscribers only|ainult tellijatele|tasuline sisu)\b"
    r"|(?:subscribe to (?:read|continue)|lugemiseks telli|sisu on kättesaadav ainult tellijatele)\b",
    re.I,
)
BAD_ROUTE_TERMS = (
    "kontakt",
    "contact",
    "toole",
    "tööle",
    "praktika",
    "isikuandmete",
    "organisatsioon",
    "ministeeriumist",
    "el-ja-rahvusvaheline",
    "pressikontakt",
    "kommunikatsiooniburoo",
)


class SourceDiscovery:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.http = HttpClient(cfg)
        self.orgs: Dict[str, OrganizationCandidate] = {}
        self.records: Dict[str, SourceRecord] = {}
        self.fallback_signatures: Dict[str, str] = {}
        self.analyzed_domains: Set[str] = set()
        self.sitemap_samples: dict[str, tuple[requests.Response, list[LatestItem]]] = {}
        self.generated_at = datetime.now(timezone.utc).isoformat()
        self.start_time = time.time()

    def progress(self, message: str) -> None:
        elapsed = time.time() - self.start_time
        print(f"[{elapsed:8.1f}s] {message}", flush=True)

    def key(self, name: str) -> str:
        return (
            re.sub(r"\W+", " ", name.lower()).strip()
            or hashlib.md5(name.encode()).hexdigest()
        )

    def add_org(self, org: OrganizationCandidate) -> None:
        key = self.key(org.name)
        old = self.orgs.get(key)
        if old:
            old.discovered_from |= org.discovered_from
            old.raw_urls |= org.raw_urls
            old.registry_code = old.registry_code or org.registry_code
            old.type = old.type or org.type
            old.parent = old.parent or org.parent
            old.email = old.email or org.email
            old.address = old.address or org.address
            if org.rank is not None:
                old.rank = max(old.rank, org.rank) if old.rank is not None else org.rank
        else:
            self.orgs[key] = org

    def import_task_sources(self) -> None:
        if not self.cfg.task_sources_file:
            return
        if not os.path.exists(self.cfg.task_sources_file):
            logging.warning("Task sources file not found: %s", self.cfg.task_sources_file)
            return
        self.progress(f"Seeding ranked sources from {self.cfg.task_sources_file}...")
        before = len(self.orgs)
        md_link_re = re.compile(r"\[[^\]]*\]\((https?://[^)]+)\)", re.I)
        raw_url_re = re.compile(r"https?://[^\s<>|)]+", re.I)
        with open(self.cfg.task_sources_file, encoding="utf-8") as handle:
            for line in handle:
                if not line.lstrip().startswith("|"):
                    continue
                cells = [
                    re.sub(r"\s+", " ", cell).strip()
                    for cell in line.strip().strip("|").split("|")
                ]
                if len(cells) < 4 or not any("http" in c.lower() for c in cells):
                    continue
                name, links_cell, org_type, rank_cell = cells[:4]
                links = md_link_re.findall(links_cell) or raw_url_re.findall(links_cell)
                urls = {u for link in links if (u := normalize_url(link))}
                if not urls:
                    continue
                try:
                    rank = int(rank_cell)
                except ValueError:
                    rank = None
                self.add_org(
                    OrganizationCandidate(
                        name=name,
                        type=org_type,
                        discovered_from={"curated_public_sector", "task_sources_markdown"},
                        raw_urls=urls,
                        rank=rank,
                    )
                )
        self.progress(
            f"Task sources import complete: added/updated {len(self.orgs) - before} organizations."
        )

    def seed_core_sources(self) -> None:
        self.progress("Seeding curated Estonian public-sector sources...")
        before = len(self.orgs)
        for name, url, org_type in CURATED_PUBLIC_SECTOR_SOURCES:
            self.add_org(
                OrganizationCandidate(
                    name=name,
                    type=org_type,
                    discovered_from={"curated_public_sector"},
                    raw_urls={url},
                )
            )
        self.progress(f"Seeded {len(self.orgs) - before} curated sources.")

    def urls_in_obj(self, obj: Any) -> Set[str]:
        found: Set[str] = set()
        if isinstance(obj, dict):
            for value in obj.values():
                found |= self.urls_in_obj(value)
        elif isinstance(obj, list):
            for value in obj:
                found |= self.urls_in_obj(value)
        elif isinstance(obj, str):
            for match in re.findall(r"https?://[^\s\"'<>]+", obj):
                url = normalize_url(match)
                if url:
                    found.add(url)
        return found

    def riha_systems(self) -> Iterator[dict]:
        url = "https://www.riha.ee/api/v1/systems"
        processed = 0
        for page in range(20):
            response = self.http.get(url, params={"page": page, "size": 100})
            if response is None or response.status_code >= 400:
                logging.warning("RIHA unavailable on page %s", page)
                return
            try:
                data = response.json()
            except ValueError:
                logging.warning("RIHA JSON parse failed on page %s", page)
                return
            if isinstance(data, list):
                items = data
            elif isinstance(data, dict):
                items = data.get("content") or data.get("items") or data.get("systems")
            else:
                return
            if not isinstance(items, list) or not items:
                return
            for item in items[: 500 - processed]:
                if isinstance(item, dict):
                    yield item
            processed += len(items)
            if processed >= 500 or isinstance(data, list) or data.get("last"):
                return
            metadata = data.get("page")
            if not isinstance(metadata, dict):
                metadata = data
            try:
                if "totalPages" in metadata:
                    if page + 1 >= int(metadata["totalPages"]):
                        return
                elif "totalElements" in metadata:
                    if processed >= int(metadata["totalElements"]):
                        return
                elif len(items) < int(metadata.get("size", 100)):
                    return
            except (TypeError, ValueError):
                return

    def import_riha_systems(self) -> None:
        if not self.cfg.include_riha:
            self.progress("Skipping RIHA import (--no-include-riha).")
            return
        self.progress("Importing RIHA systems...")
        before = len(self.orgs)
        for item in self.riha_systems():
            name = (
                item.get("name")
                or item.get("short_name")
                or item.get("shortName")
                or item.get("title")
                or "RIHA system"
            )
            owner = (
                item.get("owner")
                or item.get("administrator")
                or item.get("organization")
            )
            if isinstance(owner, dict):
                owner = owner.get("name")
            urls = set()
            for url in self.urls_in_obj(item):
                host = domain(url)
                if not host.endswith(".ee") or any(
                    host == blocked or host.endswith("." + blocked)
                    for blocked in RIHA_EXCLUDED_DOMAINS
                ):
                    continue
                urls.add(url)
            if not urls:
                continue
            self.add_org(
                OrganizationCandidate(
                    str(owner or name),
                    type="riha_system",
                    parent=str(name),
                    discovered_from={"riha"},
                    raw_urls=urls,
                )
            )
        self.progress(
            f"RIHA import complete: {len(self.orgs) - before} new organizations."
        )

    def import_e_business_register(self) -> None:
        path = self.cfg.e_business_register_file or os.getenv(
            "EBUSINESS_REGISTER_LOCAL_FILE"
        )
        remote = self.cfg.e_business_register_url or os.getenv(
            "EBUSINESS_REGISTER_JSON_URL"
        )
        if not path and not remote:
            self.progress(
                "Skipping e-Business Register import (no URL/file configured)."
            )
            return
        self.progress("Importing e-Business Register data...")
        before = len(self.orgs)
        try:
            if path:
                raw = (
                    gzip.open(path, "rt", encoding="utf-8").read()
                    if path.endswith(".gz")
                    else open(path, encoding="utf-8").read()
                )
                data = json.loads(raw)
            elif remote:
                response = self.http.get(remote)
                data = response.json() if response and response.ok else None
            else:
                return
        except Exception as exc:
            logging.warning("e-Business import failed: %s", exc)
            return
        if isinstance(data, list):
            rows = data
        elif isinstance(data, dict):
            rows = data.get("data") or data.get("items") or data.get("records") or []
        else:
            rows = []
        hints = (
            "riigi",
            "linna",
            "valla",
            "amet",
            "ministeer",
            "sihtasutus",
            "avalik-õigus",
            "omavalits",
        )
        for record in rows if isinstance(rows, list) else []:
            blob = json.dumps(record, ensure_ascii=False).lower()
            if not any(hint in blob for hint in hints):
                continue
            name = (
                record.get("name")
                or record.get("nimi")
                or record.get("arinimi")
                or record.get("business_name")
            )
            if not name:
                continue
            self.add_org(
                OrganizationCandidate(
                    str(name),
                    registry_code=str(
                        record.get("registry_code") or record.get("registrikood") or ""
                    )
                    or None,
                    type=str(
                        record.get("legal_type") or record.get("oiguslik_vorm") or ""
                    )
                    or None,
                    discovered_from={"e_business_register"},
                    raw_urls=self.urls_in_obj(record),
                    email=record.get("email")
                    or record.get("epost")
                    or record.get("e_mail"),
                    address=record.get("address") or record.get("aadress"),
                )
            )
        self.progress(
            f"e-Business Register import complete: added/updated {len(self.orgs) - before} organizations; total organizations: {len(self.orgs)}."
        )

    def import_data_portal(self) -> None:
        if not self.cfg.include_data_portal:
            self.progress(
                "Skipping Estonian Data Portal import (use --include-data-portal to enable)."
            )
            return
        self.progress("Importing Estonian Data Portal metadata...")
        before = len(self.orgs)
        for url in [
            "https://andmed.eesti.ee/api/3/action/package_search?rows=100",
            "https://andmed.eesti.ee/api/3/action/organization_list",
        ]:
            response = self.http.get(url)
            if not response or response.status_code >= 400:
                logging.warning("Data portal endpoint failed: %s", url)
                continue
            try:
                data = response.json()
            except Exception:
                continue
            result = data.get("result", {})
            items = result.get("results") if isinstance(result, dict) else result
            for item in items or []:
                if isinstance(item, str):
                    name = item
                    urls = {"https://andmed.eesti.ee"}
                else:
                    org = item.get("organization") if isinstance(item, dict) else {}
                    name = org.get("title") if isinstance(org, dict) else None
                    name = name or item.get("title") or item.get("name")
                    urls = self.urls_in_obj(item)
                if name:
                    self.add_org(
                        OrganizationCandidate(
                            str(name),
                            type="data_portal",
                            discovered_from={"data_portal"},
                            raw_urls=urls,
                        )
                    )
        self.progress(
            f"Data Portal import complete: added/updated {len(self.orgs) - before} organizations; total organizations: {len(self.orgs)}."
        )

    def fallback_signature(self, url: str) -> Optional[str]:
        base = base_url(url)
        key = domain(base)
        if key in self.fallback_signatures:
            return self.fallback_signatures[key] or None
        probe = urljoin(base, f"/__source_discovery_missing_{secrets.token_hex(8)}__")
        if not self.http.robots_allowed(probe):
            return None
        response = self.http.get(probe, timeout=min(5, self.cfg.timeout))
        signature = ""
        if response is not None and response.status_code == 200 and response.text:
            visible = parse_page(response.text).visible_text
            if visible:
                signature = content_signature(visible)
        self.fallback_signatures[key] = signature
        return signature or None

    def route_validity(
        self,
        route: RouteCandidate,
        response: Optional[requests.Response],
        text: str,
        soft404_surface: Optional[str] = None,
        redirected_to_home: bool = False,
    ) -> Tuple[bool, str]:
        if not route.robots_allowed:
            return False, "robots disallowed"
        if route.login_required:
            return False, "login required"
        if route.paywall_detected:
            return False, "paywall detected"
        if route.http_status != 200:
            return False, f"http status {route.http_status or 'missing'}"
        content_type = (
            response.headers.get("content-type", "").lower()
            if response is not None
            else ""
        )
        if any(content_type.startswith(kind) for kind in INVALID_CONTENT_TYPES):
            return False, f"unsupported content type {content_type}"
        if route.access_method == "html":
            if redirected_to_home:
                return False, "redirected to homepage"
            check_text = (
                soft404_surface if soft404_surface is not None else text
            ).lower()
            if any(pattern in check_text for pattern in SOFT_404_PATTERNS):
                return False, "soft 404"
            fallback = self.fallback_signature(route.url)
            if fallback and content_signature(text) == fallback:
                return False, "matches missing-page fallback"
            if route.route_type in ARTICLE_ROUTE_TYPES and not self.is_archive_route(
                route.url
            ):
                return False, "not an archive/feed route"
        if route.access_method == "api_public" and "json" not in content_type:
            return False, "api endpoint returned non-json content"
        if route.route_type in ARTICLE_ROUTE_TYPES and not route.latest_items:
            return False, "no latest article/update links found"
        return True, ""

    def is_archive_route(self, url: str) -> bool:
        parsed = urlparse(url)
        path = unquote(parsed.path).lower().rstrip("/")
        query = unquote(parsed.query).lower()
        parts = path.split("/")
        if any(term in parts for term in BAD_ROUTE_TERMS):
            return False
        if is_feed_path(url) or path.endswith("/avalik/uriotsing"):
            return True
        if parts[-1] in ARTICLE_SECTIONS or (
            len(parts) >= 2
            and parts[-2] in ARTICLE_SECTIONS
            and parts[-1] in CATEGORY_SLUGS
        ):
            return True
        return (path.endswith("/otsing") or "type" in query) and any(
            term in query for term in ("uudis", "news", "press", "teated", "teadaanded")
        )

    def make_route(
        self,
        url: str,
        org: OrganizationCandidate,
        title: str = "",
        anchor_text: str = "",
        source_tags: Optional[Set[str]] = None,
    ) -> Optional[RouteCandidate]:
        normalized = normalize_url(url)
        if not normalized:
            return None
        tags = source_tags or set()
        allowed = self.http.robots_allowed(normalized)
        sample = self.sitemap_samples.get(normalized)
        response = None
        if allowed:
            response = sample[0] if sample else self.http.get(normalized)
        status = response.status_code if response is not None else None
        method = access_method(normalized, status)
        if sample or "sitemap_root" in tags:
            method = "sitemap"
        elif "homepage_feed" in tags or method in {"atom", "rss"}:
            if (
                response is not None
                and "atom" in response.headers.get("Content-Type", "").lower()
            ):
                method = "atom"
            elif method != "atom":
                method = "rss"
        route_type = classify_route(normalized, title, anchor_text)
        if method in {"rss", "atom", "sitemap"}:
            route_type = method

        latest_items: List[LatestItem] = []
        text = ""
        soft404_surface = ""
        login_required = status in (401, 403)
        paywall_detected = False
        final_url = (
            response.url if response is not None and response.url else normalized
        )
        redirected_to_home = False
        export_url = normalized
        if response is not None and response.url and response.url != normalized:
            login_required |= bool(LOGIN_PATH.search(urlparse(final_url).path))
            if is_homepage_path(final_url) and not is_homepage_path(normalized):
                redirected_to_home = True
            elif domain(final_url) == domain(normalized):
                final_canonical = normalize_url(final_url)
                if final_canonical:
                    export_url = final_canonical
        if response is not None and status == 200 and not login_required:
            if method == "sitemap":
                if sample:
                    latest_items = sample[1]
                else:
                    latest_items, _ = self.sample_sitemap(export_url, response)
            elif method in {"rss", "atom"}:
                raw_feed = getattr(response, "content", None) or response.text
                latest_items = extract_feed_items(raw_feed)
            elif method == "html" and not redirected_to_home:
                page = parse_page(response.text)
                text = " ".join(page.visible_text.split())
                latest_items = extract_html_items(page, final_url)
                header_fields = (page.title, page.heading)
                login_required = page.has_login_form or any(
                    LOGIN_GATE.search(field) for field in header_fields
                )
                paywall_detected = any(
                    PAYWALL_GATE.search(field) for field in header_fields
                )
                if not latest_items:
                    login_required |= bool(LOGIN_GATE.search(page.main_text))
                    paywall_detected |= bool(PAYWALL_GATE.search(page.main_text))
                soft404_parts = [page.title, page.heading]
                if not latest_items and len(page.main_text) < 600:
                    soft404_parts.append(page.main_text)
                soft404_surface = " ".join(part for part in soft404_parts if part)
        route = RouteCandidate(
            url=export_url,
            route_type=route_type,
            access_method=method,
            http_status=status,
            robots_allowed=allowed,
            title=title[:200],
            detected_keywords=keyword_hits(export_url, title, anchor_text, text[:3000]),
            latest_items=latest_items,
            last_checked_at=self.generated_at,
            source_tags=tags,
            response_time=getattr(response, "elapsed_seconds", 0.0),
            login_required=login_required,
            paywall_detected=paywall_detected,
        )
        route.valid, route.invalid_reason = self.route_validity(
            route,
            response,
            text,
            soft404_surface=soft404_surface,
            redirected_to_home=redirected_to_home,
        )
        route.quality_score, route.quality_reasons = self.score_route(route, org)
        return route

    def score_route(
        self, route: RouteCandidate, org: OrganizationCandidate
    ) -> Tuple[int, List[str]]:
        score = 0
        reasons: List[str] = []
        tags = org.discovered_from | route.source_tags
        trust_points = [
            ("curated_public_sector", 40, "curated public sector"),
            ("riha", 25, "RIHA"),
            ("e_business_register", 30, "e-Business"),
            ("data_portal", 20, "data portal"),
        ]
        for tag, points, label in trust_points:
            if tag in tags:
                score += points
                reasons.append(label)
        if urlparse(route.url).scheme == "https":
            score += 10
            reasons.append("HTTPS")
        if route.access_method == "sitemap" and route.latest_items:
            score += 20
            reasons.append("news sitemap")
        if route.access_method in ("rss", "atom"):
            score += 30
            reasons.append("feed")
        if route.route_type in {"news", "press_releases", "public_notices"}:
            score += 25
            reasons.append(route.route_type)
        if route.latest_items:
            score += min(20, 5 * len(route.latest_items))
            reasons.append(f"{len(route.latest_items)} latest items")
        if route.robots_allowed:
            score += 10
            reasons.append("robots allowed")
        if not route.valid:
            score -= 60
            reasons.append(route.invalid_reason)
        if route.response_time > self.cfg.timeout * 0.8:
            score -= 10
        return max(0, min(100, score)), reasons[:8]

    def estimate_domain_confidence(
        self, name: str, source_domain: str, evidence: Set[str]
    ) -> float:
        score = 0.25 + min(0.35, 0.1 * len(evidence))
        tokens = [
            token
            for token in re.sub(r"[^a-z0-9õäöüšž]+", " ", name.lower()).split()
            if len(token) > 3
        ]
        if any(token in source_domain.lower() for token in tokens):
            score += 0.2
        if source_domain.endswith(".ee"):
            score += 0.15
        return round(min(1.0, score), 2)

    def homepage_candidates(
        self, source_base: str, response: Optional[requests.Response] = None
    ) -> List[Tuple[str, str, Set[str]]]:
        if response is None:
            response = self.http.get(source_base, timeout=min(8, self.cfg.timeout))
        if not response or response.status_code >= 400:
            return []
        try:
            parser = parse_page(response.text)
        except Exception:
            return []
        page_url = response.url or source_base
        found: List[Tuple[str, str, Set[str]]] = []
        for feed_url in parser.feed_links:
            normalized = normalize_url(feed_url, page_url)
            if normalized:
                found.append((normalized, "feed declaration", {"homepage_feed"}))
        source_domain = domain(source_base)
        for href, text in parser.links:
            combined = f"{href} {text}".lower()
            if not any(keyword in combined for keyword in KEYWORDS):
                continue
            normalized = normalize_url(href, page_url)
            if normalized and domain(normalized) == source_domain:
                found.append((normalized, text, {"homepage_link"}))
        return found

    def sample_sitemap(
        self,
        root_url: str,
        response: requests.Response,
        children: Optional[Set[str]] = None,
    ) -> tuple[list[LatestItem], list[str]]:
        # Share the request budget across all roots and nested indexes on a site.
        if children is None:
            children = set()
        articles: dict[str, str] = {}
        archives: dict[str, None] = {}

        def visit(url: str, document: str | bytes) -> None:
            kind, entries = parse_sitemap_xml(document)
            if kind == "sitemapindex":
                # Prefer newer lastmod dates and, for ties, later pages.
                for loc, _ in reversed(sorted(entries, key=lambda entry: entry[1])):
                    if len(children) >= MAX_SITEMAP_CHILDREN:
                        break
                    child = canonical_url(loc, url)
                    if (
                        not child
                        or child == root_url
                        or child in children
                        or not self.http.robots_allowed(child)
                    ):
                        continue
                    children.add(child)
                    result = self.http.get(child, timeout=min(8, self.cfg.timeout))
                    if result is not None and result.status_code == 200:
                        raw_child = getattr(result, "content", None) or result.text
                        visit(child, raw_child)
                return
            for loc, modified in entries:
                item = canonical_url(loc, url)
                if not item:
                    continue
                if looks_like_article_item(item):
                    articles[item] = max(modified, articles.get(item, ""))
                elif self.is_archive_route(item):
                    archives[item] = None

        raw_root = getattr(response, "content", None) or response.text
        visit(root_url, raw_root)
        items = []
        for url in sorted(articles, key=articles.__getitem__, reverse=True)[:8]:
            slug = unquote(urlparse(url).path.rsplit("/", 1)[-1])
            items.append(
                LatestItem(
                    slug.replace("-", " ")[:180],
                    url,
                    published_at="",
                    modified_at=articles[url],
                )
            )
        return items, list(archives)

    def sitemap_candidates(self, source_base: str) -> List[Tuple[str, str, Set[str]]]:
        found: List[Tuple[str, str, Set[str]]] = []
        self.sitemap_samples.clear()
        children: Set[str] = set()
        roots = [*SITEMAP_PATHS, *self.http.sitemap_urls(source_base)]
        seen = set()
        for path in roots:
            url = canonical_url(path, source_base)
            if not url or url in seen or not self.http.robots_allowed(url):
                continue
            seen.add(url)
            response = self.http.get(url, timeout=min(8, self.cfg.timeout))
            if response is None or response.status_code != 200:
                continue
            items, archives = self.sample_sitemap(url, response, children)
            if items:
                self.sitemap_samples[url] = response, items
                found.append((url, "News sitemap", {"sitemap_root"}))
            found.extend(
                (archive, "sitemap match", {"sitemap"}) for archive in archives
            )
        return found

    def fixed_path_candidates(
        self, source_base: str
    ) -> List[Tuple[str, str, Set[str]]]:
        return [
            (urljoin(source_base, path), "known path", {"known_path"})
            for path in KNOWN_PATHS + CMS_PATHS
        ]

    def candidate_routes(
        self, source_base: str, homepage: Optional[requests.Response] = None
    ) -> List[Tuple[str, str, Set[str]]]:
        candidates = [
            *self.sitemap_candidates(source_base),
            *self.homepage_candidates(source_base, homepage),
            *self.fixed_path_candidates(source_base),
        ]
        unique = {}
        for url, title, tags in candidates:
            normalized = canonical_url(url, source_base) or normalize_url(url)
            if not normalized:
                continue
            parsed = urlparse(normalized)
            key = (domain(normalized), parsed.path, parsed.query)
            previous = unique.get(key)
            if previous:
                previous[2].update(tags)
                if normalized.startswith("https:") and previous[0].startswith("http:"):
                    unique[key] = (normalized, previous[1], previous[2])
                continue
            unique[key] = (normalized, title, tags)
        ranked = sorted(
            unique.values(),
            key=lambda candidate: self.candidate_priority(candidate[0], candidate[2]),
            reverse=True,
        )
        if self.cfg.max_routes_per_domain > 0:
            return ranked[: self.cfg.max_routes_per_domain]
        return ranked

    def candidate_priority(self, url: str, tags: Optional[Set[str]] = None) -> int:
        if url in self.sitemap_samples:
            return 150
        if tags and "homepage_feed" in tags:
            return 140
        if is_feed_path(url):
            return 130
        if self.is_archive_route(url):
            return 125 if urlparse(url).query else 100
        return 0

    def analyze_domain(self, org: OrganizationCandidate, source_base: str) -> None:
        source_domain = domain(source_base)
        if source_domain in self.analyzed_domains:
            return
        self.progress(f"Analyzing domain: {source_domain} ({org.name})")
        health = self.http.get(source_base, timeout=min(5, self.cfg.timeout))
        if not health:
            self.progress(
                f"Skipping {source_domain}: domain did not respond or DNS failed."
            )
            return
        canonical = normalize_url(health.url or source_base)
        if not canonical:
            return
        source_base = base_url(canonical)
        source_domain = domain(canonical)
        if source_domain in self.analyzed_domains:
            return
        self.analyzed_domains.add(source_domain)
        record = SourceRecord(
            organization=org,
            domain=source_domain,
            base_url=source_base,
            https=urlparse(source_base).scheme == "https",
            confidence=self.estimate_domain_confidence(
                org.name, source_domain, org.discovered_from
            ),
            verified_by=set(org.discovered_from),
        )
        candidates = self.candidate_routes(source_base, health)
        self.progress(
            f"  Checking {len(candidates)} route candidates for {source_domain}..."
        )
        for index, (url, title, tags) in enumerate(candidates, 1):
            if index % 10 == 0:
                self.progress(
                    f"  {source_domain}: checked {index}/{len(candidates)}; kept {len(record.routes)} routes..."
                )
            route = self.make_route(
                url, org, title=title, anchor_text=title, source_tags=tags
            )
            if route and route.valid:
                record.routes.append(route)
        if any(route.route_type in ARTICLE_ROUTE_TYPES for route in record.routes):
            self.records[source_domain] = record
        self.progress(f"Completed {source_domain}: kept {len(record.routes)} routes.")

    def resolve_domains(self) -> None:
        limit_label = str(self.cfg.max_domains) if self.cfg.max_domains > 0 else "none"
        self.progress(
            f"Resolving and analyzing domains (usable source limit {limit_label})..."
        )
        # Imported systems may share an owner with a curated site. Defer those
        # extra URLs too, so one ministry's systems cannot crowd out the others.
        seeds = {self.key(name): url for name, url, _ in CURATED_PUBLIC_SECTOR_SOURCES}
        candidates = []
        for key, org in self.orgs.items():
            curated = "curated_public_sector" in org.discovered_from
            for raw_url in sorted(org.raw_urls):
                normalized = normalize_url(raw_url)
                if normalized:
                    primary = curated and (key not in seeds or raw_url == seeds[key])
                    candidates.append((primary, org.rank or 0, org, base_url(normalized)))

        seen_domains: Set[str] = set()
        analyzed_count = 0
        usable_count = 0
        for _, _, org, source_base in sorted(
            candidates, key=lambda row: (not row[0], -row[1])
        ):
            if self.cfg.max_domains > 0 and usable_count >= self.cfg.max_domains:
                self.progress(
                    "Reached --max-domains usable source limit; stopping domain analysis."
                )
                return
            source_domain = domain(source_base)
            if source_domain in seen_domains or source_domain in self.analyzed_domains:
                continue
            seen_domains.add(source_domain)
            self.analyze_domain(org, source_base)
            analyzed_count += 1
            record = self.records.get(source_domain)
            if record and self.article_routes(record):
                usable_count += 1
            progress_total = (
                f"{usable_count}/{self.cfg.max_domains}"
                if self.cfg.max_domains > 0
                else str(usable_count)
            )
            self.progress(
                f"Domain progress: {analyzed_count} analyzed; {progress_total} usable domains found."
            )

    def article_routes(self, record: SourceRecord) -> List[RouteCandidate]:
        routes = [
            route
            for route in record.routes
            if route.valid
            and route.route_type in ARTICLE_ROUTE_TYPES
            and route.latest_items
        ]
        routes.sort(key=lambda route: route.quality_score, reverse=True)
        return routes

    def export_json(self) -> None:
        self.progress(f"Exporting results to {self.cfg.output}...")
        sources = []
        route_count = high = 0
        for record in self.records.values():
            article_routes = self.article_routes(record)
            if not article_routes:
                continue
            route_count += len(article_routes)
            high += sum(1 for route in article_routes if route.quality_score >= 70)
            sources.append(
                {
                    "organization": {
                        "name": record.organization.name,
                        "registry_code": record.organization.registry_code,
                        "type": record.organization.type,
                        "parent": record.organization.parent,
                        "discovered_from": sorted(record.organization.discovered_from),
                    },
                    "confidence": record.confidence,
                    **(
                        {"rank": record.organization.rank}
                        if record.organization.rank is not None
                        else {}
                    ),
                    "website": record.base_url,
                    "domain": record.domain,
                    "articles_news_routes": [
                        {
                            "url": route.url,
                            "route_type": route.route_type,
                            "access_method": route.access_method,
                            "http_status": route.http_status,
                            "quality_score": route.quality_score,
                            "title": route.title,
                            "latest_items": [
                                {
                                    "title": item.title,
                                    "url": item.url,
                                    "published_at": item.published_at,
                                    **(
                                        {"modified_at": item.modified_at}
                                        if item.modified_at
                                        else {}
                                    ),
                                }
                                for item in route.latest_items
                            ],
                        }
                        for route in article_routes
                    ],
                }
            )
        root = {
            "generated_at": self.generated_at,
            "script_version": SCRIPT_VERSION,
            "country": "Estonia",
            "summary": {
                "organizations_discovered": len(self.orgs),
                "domains_discovered": len(self.records),
                "article_news_routes_discovered": route_count,
                "high_quality_article_news_routes": high,
            },
            "sources": sources,
        }
        with open(self.cfg.output, "w", encoding="utf-8") as file:
            json.dump(root, file, ensure_ascii=False, indent=2)
        self.progress(
            f"JSON export complete: {route_count} article/news routes across {len(sources)} exported domains."
        )

    def print_ranked_table(self) -> None:
        self.progress("Printing top ranked article/news routes...")
        rows = []
        for record in self.records.values():
            for route in self.article_routes(record):
                rows.append(
                    (
                        route.quality_score,
                        record.organization.name,
                        record.domain,
                        route,
                    )
                )
        rows.sort(reverse=True, key=lambda row: row[0])
        print(
            "| Rank | Organization | Domain | Route Type | Access | Score | URL | Reasons |"
        )
        print("|---:|---|---|---|---|---:|---|---|")
        for index, (score, name, source_domain, route) in enumerate(rows[:25], 1):
            reasons = "; ".join(route.quality_reasons)
            print(
                f"| {index} | {name[:60]} | {source_domain} | {route.route_type} | {route.access_method} | {score} | {route.url} | {reasons} |"
            )

    def run(self) -> None:
        self.start_time = time.time()
        self.progress("Starting Estonian public-sector source discovery.")
        self.seed_core_sources()
        self.import_task_sources()
        self.import_e_business_register()
        self.import_riha_systems()
        self.import_data_portal()
        self.resolve_domains()
        self.export_json()
        self.print_ranked_table()
        elapsed = time.time() - self.start_time
        self.progress(
            f"Finished in {elapsed:.1f} seconds ({elapsed / 60:.1f} minutes)."
        )
