"""Offline regression tests for Stage 1. No test may contact a live site."""

import json
import sys
import tempfile
import unittest
from email.utils import formatdate
from pathlib import Path
from unittest.mock import Mock, patch

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "finding-sources"))

from ps_discovery import SourceDiscovery
from ps_http import HttpClient
from ps_models import CURATED_PUBLIC_SECTOR_SOURCES, Config, OrganizationCandidate
from ps_parsing import (
    classify_route,
    domain,
    extract_feed_items,
    looks_like_article_item,
    parse_page,
    parse_sitemap_xml,
)

BASE = "https://maaruum.ee"
ARCHIVE = BASE + "/uudised"
ARTICLE = '<a href="/uudised/algab-uus-hange">Algab uus hange</a>'


def response(url, body: str | bytes = "", status=200, typ="text/html"):
    result = requests.Response()
    result.url = url
    result.status_code = status
    result.headers["Content-Type"] = typ
    result.encoding = requests.utils.get_encoding_from_headers(result.headers)
    result._content = body.encode() if isinstance(body, str) else body
    return result


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.http = HttpClient(Config(delay=0))
        self.get_mock = Mock()
        self.http.session.get = self.get_mock

    def get_response(self, url):
        result = self.http.get(url)
        assert result is not None
        return result

    def test_decoding_precedence(self):
        for typ, meta, encoding in [
            ("text/html", "", "utf-8"),
            ("text/xml", "", "utf-8"),
            ("application/xml", "", "utf-8"),
            ("text/html", '<meta charset="windows-1252">', "cp1252"),
            ("text/html", "<META charset='utf-8'>", "utf-8"),
            ('text/html; charset="ISO-8859-1"', '<meta charset="utf-8">', "latin-1"),
            ("text/html; charset=unknown", '<meta charset="utf-8">', "utf-8"),
        ]:
            with self.subTest(typ=typ, meta=meta):
                body = meta + "ÕÄÖÜ õäöü"
                self.get_mock.return_value = response(
                    BASE, body.encode(encoding), typ=typ
                )
                self.assertEqual(self.get_response(BASE).text, body)

    @patch("ps_http.time.time", return_value=1000)
    @patch("ps_http.time.sleep")
    def test_retry_after_seconds_and_http_date(self, sleep, now):
        busy = response(BASE, status=429)
        busy.headers["Retry-After"] = "5"
        unavailable = response(BASE, status=503)
        unavailable.headers["Retry-After"] = formatdate(1008, usegmt=True)
        self.get_mock.side_effect = [busy, unavailable, response(BASE)]
        self.assertEqual(self.get_response(BASE).status_code, 200)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [5, 8])

    def test_long_retry_after_defers_only_this_host(self):
        busy = response(BASE, status=429)
        busy.headers["Retry-After"] = "86400"
        self.get_mock.side_effect = [busy, response("https://www.ria.ee")]
        self.assertEqual(self.get_response(BASE).status_code, 429)
        self.assertIsNone(self.http.get(ARCHIVE))
        self.assertEqual(self.get_response("https://www.ria.ee").status_code, 200)


class ParsingTests(unittest.TestCase):
    def test_link_languages_and_feeds(self):
        page = parse_page("""
            <link rel="alternate" hreflang="en" href="/en">
            <link rel="alternate" type="text/html" href="/et">
            <link rel="alternate" type="application/xml" href="/sitemap.xml">
            <link rel="alternate" type="application/rss+xml" href="/export">
            <link type="application/atom+xml" href="/export2">
            <link type="text/xml" href="/export3">
            <link href="/et/rss.xml"><link href="/feed"><link href="/uudised.rss">
        """)
        self.assertEqual(
            page.feed_links,
            ["/export", "/export2", "/export3", "/et/rss.xml", "/feed", "/uudised.rss"],
        )

    def test_bom_and_malformed_feed(self):
        items = extract_feed_items(
            '\ufeff<rss version="2.0"><channel><item><title>Õppus</title>'
            "<link>https://mil.ee/uudis/oppus</link></item>"
        )
        self.assertEqual(items[0].title, "Õppus")
        self.assertEqual(items[0].url, "https://mil.ee/uudis/oppus")

    def test_atom_and_elementtree_fallback(self):
        atom = """<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Uus määrus</title><link href="https://www.ria.ee/uudis/maarus" />
          <updated>2026-02-01</updated></entry></feed>"""
        items = extract_feed_items(atom)
        with patch("ps_parsing.feedparser.parse", side_effect=ValueError):
            self.assertEqual(extract_feed_items(atom), items)
        self.assertEqual(items[0].published_at, "2026-02-01")

    def test_articles_and_categories(self):
        for section in (
            "uudised",
            "uudis",
            "pressiteated",
            "pressiteade",
            "teated",
            "teadaanded",
            "aktuaalne",
            "artiklid",
        ):
            self.assertTrue(looks_like_article_item(f"/et/{section}/uus-kord"))
        self.assertTrue(looks_like_article_item("/2026/08/16/taasavatud"))
        self.assertTrue(looks_like_article_item("/2026-08-16-taasavatud"))
        self.assertTrue(
            looks_like_article_item(
                "/uudised-ja-kontakt/uudised/ametisse-asub-uus-juht",
                "Tööle asub uus juht",
            )
        )
        for slug in (
            "pressiteated",
            "liiklusinfo",
            "oopaevainfo",
            "arhiiv",
            "koned",
            "k%C3%B5ned",
            "teadaanded",
            "rss",
            "2026",
            "page/2",
            "info.pdf",
        ):
            with self.subTest(slug=slug):
                self.assertFalse(
                    looks_like_article_item("/uudised/" + slug, "Kõik uudised")
                )

    def test_sitemap_parsing(self):
        self.assertEqual(
            parse_sitemap_xml(
                '<x:urlset xmlns:x="urn:x"><x:url><x:loc>/uudis/test?a=1&amp;b=2</x:loc><x:lastmod>2026-05-01</x:lastmod></x:url></x:urlset>'
            ),
            ("urlset", [("/uudis/test?a=1&b=2", "2026-05-01")]),
        )
        self.assertEqual(parse_sitemap_xml("<urlset>"), ("", []))
        self.assertEqual(parse_sitemap_xml("<html/>"), ("", []))


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.discovery = SourceDiscovery(Config(delay=0))
        self.discovery.progress = Mock()
        self.org = OrganizationCandidate(
            "Maa- ja Ruumiamet", discovered_from={"curated_public_sector"}
        )
        self.pages = {}
        self.requests = []
        self.discovery.http.session.get = Mock(side_effect=self.fetch)

    def fetch(self, url, **kwargs):
        self.requests.append(url)
        if "/__source_discovery_missing_" in url:
            url = "missing"
        return self.pages.get(url, response(url, status=404))

    def make_route(self, url, **kwargs):
        route = self.discovery.make_route(url, self.org, **kwargs)
        assert route is not None
        return route

    def route(self, body):
        self.pages[ARCHIVE] = response(ARCHIVE, body)
        return self.make_route(ARCHIVE)

    def test_portal_chrome_is_not_a_gate_or_missing_page(self):
        route = self.route(f"""
            <title>Uudised</title>
            <style>.not-found {{display:none}}</style>
            <script>const login="paywall"; const error="page not found";</script>
            <header><a href="/user/login">Logi sisse</a></header>
            <main class="not-found"><h1>Uudised</h1><p hidden>Lehte ei leitud</p>{ARTICLE}</main>
        """)
        self.assertTrue(route.valid, route.invalid_reason)
        self.assertFalse(route.login_required)
        self.assertFalse(route.paywall_detected)
        route = self.route("<nav>Logi sisse</nav><main>Uudised</main>")
        self.assertFalse(route.login_required)

        self.assertFalse(
            self.route('<a href="/login">Logi sisse</a><h1>Uudised</h1>').login_required
        )

    def test_declared_atom_feed_without_extension(self):
        self.pages[BASE] = response(
            BASE, '<link rel="alternate" type="application/atom+xml" href="/export">'
        )
        self.pages[BASE + "/export"] = response(
            BASE + "/export",
            """<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Uus määrus</title><link href="https://maaruum.ee/uudis/maarus" />
          <updated>2026-02-01</updated></entry></feed>""",
            typ="application/atom+xml",
        )
        ((url, _, tags),) = self.discovery.homepage_candidates(BASE)
        route = self.make_route(url, source_tags=tags)
        self.assertEqual(
            (route.route_type, route.access_method, route.valid), ("atom", "atom", True)
        )

    def test_status_and_redirect_gates(self):
        for status in (401, 403):
            self.pages[ARCHIVE] = response(ARCHIVE, status=status)
            route = self.make_route(ARCHIVE)
            self.assertEqual(route.http_status, status)
            self.assertTrue(route.login_required)
            self.assertFalse(route.valid)
        for path in ("/login", "/user/login?next=abc", "/sso", "/et/auth/start"):
            self.pages[ARCHIVE] = response(BASE + path, ARTICLE)
            route = self.make_route(ARCHIVE)
            self.assertTrue(route.login_required)
            self.assertFalse(route.valid)

    def test_visible_gates_and_soft_404(self):
        for markup, reason in [
            ("<title>Logi sisse | Portaal</title>", "login required"),
            ("<main>Palun logige sisse</main>", "login required"),
            ("<main><h1>Ainult tellijatele</h1></main>", "paywall detected"),
            ("<h1>Lehekülge ei leitud</h1>", "soft 404"),
            ("<title>Page not found</title>", "soft 404"),
            ("<main>Lehte ei <b>leitud</b></main>", "soft 404"),
        ]:
            with self.subTest(markup=markup):
                self.assertEqual(self.route(markup).invalid_reason, reason)

    def test_fallback_signature_uses_same_normalized_visible_slice(self):
        repeated = "Tere maailm " * 600
        self.pages["missing"] = response(
            BASE, "<script>random1</script>" + repeated + "other"
        )
        route = self.route(
            "<style>random2</style>" + repeated.upper().replace(" ", "   ") + ARTICLE
        )
        self.assertEqual(route.invalid_reason, "matches missing-page fallback")
        self.assertTrue(self.route("Different " + ARTICLE).valid)
        self.assertEqual(
            sum("__source_discovery_missing_" in url for url in self.requests), 1
        )

    def test_archive_routes(self):
        for path in (
            "/et/uudised-ja-kontakt/uudised",
            "/uudised-ja-teated",
            "/meedia/uudised",
            "/et/aktuaalne",
            "/et/teated",
            "/et/uudised/pressiteated",
            "/et/rss.xml",
            "/uudised/rss",
            "/rss/uudised",
            "/otsing?filters%5Btype%5D=Uudis",
            "/otsing?category=pressiteated",
            "/avalik/uriotsing",
        ):
            with self.subTest(path=path):
                self.assertTrue(self.discovery.is_archive_route(BASE + path))
                self.assertNotEqual(classify_route(BASE + path), "unknown")
        self.assertFalse(
            self.discovery.is_archive_route(ARCHIVE + "/artikkel-uue-seaduse-kohta")
        )
        self.assertFalse(
            self.discovery.is_archive_route(BASE + "/otsing?category=kontakt")
        )

    def test_health_response_supplies_homepage_candidates_once(self):
        self.pages[BASE] = response(
            BASE + "/et/", '<a href="eriuudised">Uudised</a>'
        )
        self.discovery.analyze_domain(self.org, BASE)
        self.assertEqual(self.requests.count(BASE), 1)
        self.assertIn(BASE + "/et/eriuudised", self.requests)

    def test_redirect_host_and_deduplication(self):
        old = "http://www.maaamet.ee"
        self.pages[old] = response(BASE + "/et")
        self.pages[BASE] = response(
            BASE,
            """
            <a href="http://www.maaruum.ee/uudised">Uudised</a>
            <a href="https://maaruum.ee/uudised/#top">Uudised</a>""",
        )
        self.pages[ARCHIVE] = response(ARCHIVE, ARTICLE)
        self.discovery.analyze_domain(self.org, old)
        self.discovery.analyze_domain(self.org, BASE)
        self.assertEqual(list(self.discovery.records), ["maaruum.ee"])
        record = self.discovery.records["maaruum.ee"]
        self.assertEqual(record.base_url, BASE)
        self.assertTrue(record.https)
        self.assertEqual([r.url for r in record.routes], [ARCHIVE])
        self.assertEqual(self.requests.count(ARCHIVE), 1)
        self.assertFalse(any(url.startswith(old + "/") for url in self.requests))

    def test_nested_sitemap_is_exported_once_with_news_only(self):
        self.discovery.cfg.max_routes_per_domain = 1
        self.pages[BASE] = response(BASE, "<main>JS</main>")
        root = BASE + "/sitemap.xml"
        self.pages[root] = response(
            root,
            """<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>/nested.xml</loc><lastmod>2026-01-02</lastmod></sitemap>
          <sitemap><loc>/old.xml</loc><lastmod>2024-01-02</lastmod></sitemap>
        </sitemapindex>""",
        )
        nested = BASE + "/nested.xml"
        self.pages[nested] = response(
            nested,
            "<sitemapindex>"
            + "".join(
                f"<sitemap><loc>{root}?page={i}</loc></sitemap>" for i in range(1, 8)
            )
            + "<sitemap><loc>/sitemap.xml</loc></sitemap></sitemapindex>",
        )
        page = root + "?page=7"
        self.pages[page] = response(
            page,
            """<urlset>
          <url><loc>/uudised/pressiteated</loc></url>
          <url><loc>/uudised/vanem-uudis</loc><lastmod>2025-01-01</lastmod></url>
          <url><loc>http://www.maaruum.ee/uudised/uus-uudis</loc><lastmod>2026-01-01</lastmod></url>
          <url><loc>https://elsewhere.ee/uudised/other-news</loc></url>
        </urlset>""",
        )
        with tempfile.TemporaryDirectory() as output:
            file = Path(output) / "sources.json"
            self.discovery.cfg.output = str(file)
            self.discovery.analyze_domain(self.org, BASE)
            self.discovery.export_json()
            data = json.loads(file.read_text())
        self.assertEqual(data["summary"]["article_news_routes_discovered"], 1)
        (route,) = data["sources"][0]["articles_news_routes"]
        self.assertEqual(
            (route["url"], route["route_type"], route["access_method"]),
            (root, "sitemap", "sitemap"),
        )
        self.assertEqual(
            [i["url"] for i in route["latest_items"]],
            [ARCHIVE + "/uus-uudis", ARCHIVE + "/vanem-uudis"],
        )
        self.assertEqual(route["latest_items"][0]["published_at"], "")
        self.assertEqual(route["latest_items"][0]["modified_at"], "2026-01-01")
        self.assertEqual(self.requests.count(root), 1)
        self.assertIn(root + "?page=6", self.requests)
        self.assertNotIn(root + "?page=5", self.requests)
        self.assertNotIn(BASE + "/old.xml", self.requests)

    def test_robots_sitemaps_and_rejected_roots(self):
        robots = BASE + "/robots.txt"
        self.pages[robots] = response(
            robots,
            f"User-agent: *\nDisallow: /skip\nSitemap: {BASE}/index.xml\nSitemap: {BASE}/skip.xml\n",
        )
        custom = BASE + "/index.xml"
        self.pages[custom] = response(
            custom, "<urlset><url><loc>/uudis/teadaanne</loc></url></urlset>"
        )
        for path, body in [
            ("/sitemap.xml", "<urlset><url><loc>/uudised/arhiiv</loc></url></urlset>"),
            ("/sitemap_index.xml", "<html>" + ARTICLE + "</html>"),
        ]:
            self.pages[BASE + path] = response(BASE + path, body)
            self.assertFalse(self.make_route(BASE + path).valid)
        candidates = self.discovery.sitemap_candidates(BASE)
        routes = [
            self.make_route(url, source_tags=tags)
            for url, _, tags in candidates
            if "sitemap_root" in tags
        ]
        self.assertEqual(
            [(r.url, r.route_type, r.valid) for r in routes],
            [(custom, "sitemap", True)],
        )
        self.assertEqual(self.requests.count(robots), 1)
        self.assertNotIn(BASE + "/skip.xml", self.requests)

    def test_riha_pagination_and_filter(self):
        for metadata in ({"totalPages": 2}, {"totalElements": 2}):
            with self.subTest(metadata=metadata):
                pages = [
                    {
                        "content": [
                            {
                                "name": "Vendor",
                                "urls": [
                                    "https://info.webware.ee",
                                    "http://mnt.ee",
                                    "https://example.com",
                                ],
                            }
                        ],
                        **metadata,
                    },
                    {
                        "items": [
                            {"owner": {"name": "Public"}, "url": "https://agency.ee"}
                        ],
                        **metadata,
                    },
                ]
                self.discovery.http.get = Mock(
                    side_effect=[response(BASE, json.dumps(page)) for page in pages]
                )
                self.discovery.import_riha_systems()
                self.assertEqual(
                    [
                        c.kwargs["params"]["page"]
                        for c in self.discovery.http.get.call_args_list
                    ],
                    [0, 1],
                )
                self.assertEqual(list(self.discovery.orgs), ["public"])
                self.assertEqual(
                    self.discovery.orgs["public"].raw_urls, {"https://agency.ee/"}
                )

    def test_curated_domains_first_even_for_merged_owners(self):
        for tag in ("riha", "data_portal"):
            self.discovery.add_org(
                OrganizationCandidate(
                    tag, raw_urls={f"https://{tag}.ee"}, discovered_from={tag}
                )
            )
        self.discovery.seed_core_sources()
        self.discovery.add_org(
            OrganizationCandidate(
                "Vabariigi Valitsus",
                raw_urls={"https://aaa.ee"},
                discovered_from={"riha"},
            )
        )
        self.discovery.cfg.max_domains = len(CURATED_PUBLIC_SECTOR_SOURCES)
        self.discovery.analyze_domain = Mock()
        self.discovery.resolve_domains()
        analyzed_order = [
            domain(call.args[1])
            for call in self.discovery.analyze_domain.call_args_list
        ]
        curated_set = {domain(url) for _, url, _ in CURATED_PUBLIC_SECTOR_SOURCES}
        self.assertEqual(set(analyzed_order[: len(curated_set)]), curated_set)
        self.assertIn("maaruum.ee", curated_set)
        self.assertNotIn("maaamet.ee", curated_set)
        self.assertTrue(
            {"ut.ee", "riigikogu.ee", "pta.agri.ee", "err.ee", "tallinn.ee"} <= curated_set
        )

    def test_redirect_relative_link_and_homepage_rejection(self):
        # Redirect from /news to /et/uudised/ must resolve relative href inside /et/uudised/.
        self.pages[BASE + "/news"] = response(
            BASE + "/et/uudised/",
            '<html><head><title>Uudised</title></head><body><main><h1>Uudised</h1>'
            '<a href="uus-uudis">Uus uudis teade</a></main></body></html>',
        )
        valid_route = self.make_route(BASE + "/news")
        self.assertTrue(valid_route.valid)
        self.assertEqual(valid_route.url, BASE + "/et/uudised")
        self.assertEqual(valid_route.latest_items[0].url, BASE + "/et/uudised/uus-uudis")

        # Redirect to homepage with featured article link must be rejected.
        self.pages[BASE + "/pressiteated"] = response(
            BASE + "/",
            f"<html><head><title>Avaleht</title></head><body><main>{ARTICLE}</main></body></html>",
        )
        home_route = self.make_route(BASE + "/pressiteated")
        self.assertFalse(home_route.valid)
        self.assertEqual(home_route.invalid_reason, "redirected to homepage")

    def test_login_gate_with_sidebar_link_and_soft404_headline_in_listing(self):
        # Login page with an unrelated sidebar article link must still be rejected.
        self.pages[BASE + "/uudised"] = response(
            BASE + "/uudised",
            f"<html><head><title>Logi sisse</title></head><body><main><h1>Logi sisse</h1>"
            f'<form><input type="password" name="pw"></form></main><aside>{ARTICLE}</aside></body></html>',
        )
        login_route = self.make_route(BASE + "/uudised")
        self.assertFalse(login_route.valid)
        self.assertTrue(login_route.login_required)

        # Legitimate listing whose article headline quotes "Lehte ei leitud" must NOT be rejected.
        self.pages[BASE + "/pressiteated"] = response(
            BASE + "/pressiteated",
            '<html><head><title>Pressiteated</title></head><body><main><h1>Pressiteated</h1>'
            '<a href="/uudised/veateade-lehte-ei-leitud">Miks kuvatakse veateadet Lehte ei leitud</a>'
            "</main></body></html>",
        )
        listing_route = self.make_route(BASE + "/pressiteated")
        self.assertTrue(listing_route.valid)

    def test_windows_1257_xml_feed_preserves_estonian_characters(self):
        xml = (
            '<?xml version="1.0" encoding="windows-1257"?>'
            "<rss version='2.0'><channel><item>"
            "<title>Õun &amp; Jõgi</title>"
            "<link>https://min.ee/uudised/oun-ja-jogi</link>"
            "</item></channel></rss>"
        ).encode("cp1257")
        resp = response(BASE + "/rss.xml", xml, typ="application/xml")
        self.pages[BASE + "/rss.xml"] = resp
        route = self.make_route(BASE + "/rss.xml")
        self.assertTrue(route.valid)
        self.assertEqual(route.latest_items[0].title, "Õun & Jõgi")
