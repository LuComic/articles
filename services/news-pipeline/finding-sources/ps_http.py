from __future__ import annotations

import codecs
import logging
import re
import time
from email.utils import parsedate_to_datetime
from typing import Dict, Optional, Set
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import requests
from ps_models import DEFAULT_UA, Config

RETRY_STATUSES = {429, 500, 502, 503, 504}
MAX_RETRY_AFTER = 3600.0
CHARSET = re.compile(r"""\bcharset\s*=\s*["']?([\w.:-]+)""", re.I)
XML_ENCODING = re.compile(r"""<\?xml\b[^>]*?\bencoding\s*=\s*["']([\w.:-]+)""", re.I)


def response_encoding(response: requests.Response) -> str:
    # requests defaults text/html to Latin-1 even when the site serves UTF-8.
    content_type = response.headers.get("Content-Type", "")
    head = response.content[:4096].decode("ascii", errors="ignore")
    xml_match = XML_ENCODING.search(head)
    declarations = [content_type, *re.findall(r"<meta\b[^>]*>", head, re.I)]
    candidates: list[str] = []
    for declaration in declarations:
        match = CHARSET.search(declaration)
        if match:
            candidates.append(match[1])
    if xml_match:
        candidates.append(xml_match[1])
    for enc in candidates:
        try:
            codecs.lookup(enc)
            if enc.lower().replace("-", "") in {"iso88591", "latin1", "windows1252"}:
                try:
                    response.content.decode("utf-8-sig")
                    return "utf-8"
                except UnicodeDecodeError:
                    pass
            return enc
        except LookupError:
            continue
    return "utf-8"


def retry_after(response: requests.Response) -> float:
    value = response.headers.get("Retry-After", "").strip()
    if response.status_code not in (429, 503) or not value:
        return 0
    try:
        if value.isdigit():
            return min(MAX_RETRY_AFTER, float(value))
        return min(
            MAX_RETRY_AFTER,
            max(0.0, parsedate_to_datetime(value).timestamp() - time.time()),
        )
    except (ValueError, OverflowError, TypeError):
        return 0


class HttpClient:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.session = requests.Session()
        ua = DEFAULT_UA.replace("contact@example.com", cfg.contact_email)
        self.session.headers.update(
            {
                "User-Agent": ua,
                "Accept": "text/html,application/xhtml+xml,application/xml,application/json,*/*",
            }
        )
        self.last_hit: Dict[str, float] = {}
        self.retry_at: Dict[str, float] = {}
        self.robots: Dict[str, RobotFileParser] = {}
        self.dead_domains: Set[str] = set()

    def _domain(self, url: str) -> str:
        return urlparse(url).netloc.lower()

    def get(self, url: str, **kwargs) -> Optional[requests.Response]:
        domain = self._domain(url)
        if domain in self.dead_domains:
            return None
        now = time.time()
        if now < self.retry_at.get(domain, 0):
            return None
        wait = self.cfg.delay - (now - self.last_hit.get(domain, 0))
        if wait > 0:
            time.sleep(wait)
        timeout = kwargs.pop("timeout", self.cfg.timeout)
        for attempt in range(3):
            try:
                start = time.time()
                response = self.session.get(
                    url, timeout=timeout, allow_redirects=True, **kwargs
                )
                response.elapsed_seconds = time.time() - start  # type: ignore[attr-defined]
                self.last_hit[domain] = time.time()
                if response.status_code in RETRY_STATUSES:
                    delay = retry_after(response)
                    # Long cooldowns shouldn't stall discovery of unrelated sites.
                    if delay and (delay > self.cfg.timeout or attempt == 2):
                        self.retry_at[domain] = time.time() + delay
                    elif attempt < 2:
                        time.sleep(max(delay, 2**attempt, self.cfg.delay))
                        continue
                response.encoding = response_encoding(response)
                return response
            except requests.RequestException as exc:
                logging.warning("GET failed %s: %s", url, exc)
                msg = str(exc).lower()
                if any(
                    text in msg
                    for text in [
                        "failed to resolve",
                        "name or service not known",
                        "nodename nor servname",
                        "temporary failure in name resolution",
                    ]
                ):
                    self.dead_domains.add(domain)
                    return None
                if attempt < 2:
                    time.sleep(2**attempt)
        return None

    def _robots_parser(self, url: str) -> RobotFileParser:
        parsed = urlparse(url)
        base = f"{parsed.scheme}://{parsed.netloc}"
        key = parsed.netloc.lower()
        if key not in self.robots:
            rp = RobotFileParser()
            robots_url = urljoin(base, "/robots.txt")
            rp.set_url(robots_url)
            try:
                response = self.get(robots_url, timeout=min(5, self.cfg.timeout))
                lines = (
                    response.text.splitlines()
                    if response and response.status_code < 500
                    else []
                )
                rp.parse(lines)
            except Exception:
                rp.parse([])
            self.robots[key] = rp
        return self.robots[key]

    def robots_allowed(self, url: str) -> bool:
        user_agent = str(self.session.headers["User-Agent"])
        return self._robots_parser(url).can_fetch(user_agent, url)

    def sitemap_urls(self, url: str) -> list[str]:
        return self._robots_parser(url).site_maps() or []
