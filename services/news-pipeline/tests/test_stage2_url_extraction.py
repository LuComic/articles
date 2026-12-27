"""Offline regression tests for the Stage 2 crawler."""

import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import call, patch

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "extracting-urls"))
import extract_news_urls as stage2

BASE = "https://agency.ee"


def context(path="/et/uudised", route_type="news", **fields):
    route = {"url": BASE + path, "route_type": route_type, **fields}
    source = {"domain": "agency.ee", "articles_news_routes": [route]}
    return next(iter(stage2.iter_route_contexts({"sources": [source]})))


def discover(ctx, responses, **kwargs):
    visited = []

    def get(url, timeout, *, budget):
        visited.append(url)
        result = responses[url.removeprefix(BASE)]
        if isinstance(result, Exception):
            raise result
        if isinstance(result, str):
            return url, "text/html", result
        return url, *result

    with patch.object(stage2, "fetch", side_effect=get):
        return list(stage2.discover_route(ctx, 10, **kwargs)), visited


class UrlTests(unittest.TestCase):
    def test_non_articles_in_listings_and_feeds(self):
        cases = [
            ("riigikontroll.ee/taxonomy/term/174", ""),
            ("agency.ee/et/taxonomy/term/401/?page=2", ""),
            ("bolt.eu/et-ee/support/categories/115000431394", ""),
            ("bolt.eu/support/category/kliendid/1234", ""),
            ("agency.ee/uudised/liitu-uudiskirjaga", ""),
            ("www.eestipank.ee/kalender/kommentaar-08012027", ""),
            ("eestipank.ee/publikatsioonid/majandus/2026/majandus-42026", ""),
            ("www.koda.ee/et/uudised/podcast", ""),
            ("koda.ee/et/uudised/liitu-uudiskirjaga", ""),
            ("koda.ee/et/node/3561", ""),
            ("koda.ee/node/2222", " OTSING   liikmeskonnast "),
            ("stat.ee/et/uudised/andmeanaluutik-11", ""),
            ("stat.ee/et/uudised/andmehalduse-teenusejuht", ""),
            ("stat.ee/et/uudised/vaba-koht", "Tule statistikaametisse arendajaks"),
            ("stat.ee/uudised/koht", "Andme&shy;analüütik"),
            ("www.tkmgrupp.ee/investorile/uldkoosolek-2026", ""),
            ("eis.ee/eis-strateegia-2026-2028", ""),
            ("pangaliit.ee/finantskirjaoskus/tegevused/rahatarkuse-kuu-2027", ""),
            ("WWW.TKMGRUPP.EE:443/et/investorile/%C3%BCldkoosolek-2026", ""),
        ]
        for url, title in cases:
            for feed in (False, True):
                with self.subTest(url=url, feed=feed):
                    self.assertFalse(stage2.looks_like_article("https://" + url, title, feed=feed))

    def test_numeric_and_dated_articles_remain_valid(self):
        for url in [
            "https://koda.ee/et/node/14235",
            "https://agency.ee/teema-1234",
            "https://pangaliit.ee/uudised/rahatarkuse-kuu-2027",
            "https://eis.ee/majanduse-ulevaade-2026",
            "https://stat.ee/et/uudised/andmeanaluutik-selgitab-tulemusi-2026",
            "https://agency.ee/2026/12/27/uus-kord",
            "https://agency.ee/node/3561",
        ]:
            with self.subTest(url=url):
                self.assertTrue(stage2.looks_like_article(url))

    def test_feed_and_saved_samples_apply_title_rules(self):
        url = "https://stat.ee/et/uudised/uus-voimalus"
        title = "Statistikaameti teenustiim ootab liituma arendajat"
        xml = f"<rss><channel><item><link>{url}</link><title>{title}</title></item></channel></rss>"
        self.assertEqual(list(stage2.parse_feed(xml, BASE)), [])
        ctx = context("/rss", "rss", latest_items=[
            {"url": url, "title": title},
            {"url": "https://koda.ee/node/123", "anchor_text": "Otsing liikmeskonnast"},
            {"url": "/taxonomy/term/123"},
            {"url": "/node/14235"},
        ])
        rows, _ = discover(ctx, {"/rss": requests.Timeout("offline")})
        self.assertEqual([r["url"] for r in rows if "url" in r], [BASE + "/node/14235"])

    def test_category_paths_and_archives(self):
        for path in [
            "https://www.politsei.ee/et/uudised/liiklusinfo",
            "https://politsei.ee/et/uudised/pressiteated?foo=1",
            "https://rescue.ee/et/uudised/oopaevainfo/",
            "https://rescue.ee/et/uudised/pressiteated",
            *[
                f"{BASE}/news/{slug}"
                for slug in (
                    "uudised",
                    "koned",
                    "arhiiv",
                    "kategooria",
                    "otsing",
                    "kontakt",
                    "pressikontakt",
                    "privaatsus",
                    "sitemap",
                    "feed",
                    "rss",
                    "2024/01",
                    "category/my-category",
                    "page/2",
                    "file.PDF",
                    "photo.jpg",
                )
            ],
        ]:
            with self.subTest(path=path):
                self.assertFalse(stage2.looks_like_article(path))
                self.assertFalse(stage2.looks_like_article(path, feed=True))

    def test_legitimate_paths(self):
        for path in [
            "/et/uudised/liiklusinfo-25-05-2026-13531",
            "/et/uudised/pressiteated/tana",
            "/uudis/42",
            "/news/a",
            "/pressiteated/kontaktisik-vahetus",
            "/pressiteade/abc",
            "/teated/teade",
            "/teadaanded/test",
            "/aktuaalne/slug",
            "/artiklid/artikkel",
            "/lugu/lugu-42",
            "/2026/04/sundmus",
            "/node/14235",
            "/teema-1234",
        ]:
            with self.subTest(path=path):
                self.assertTrue(stage2.looks_like_article(BASE + path))

    def test_language_hint(self):
        for lang in ("en", "et", "ru", "uk"):
            self.assertEqual(stage2.infer_language(f"{BASE}/{lang}/news/test", "/et/"), lang)
            self.assertEqual(stage2.infer_language("/news/test", f"/{lang}/news"), lang)
        self.assertIsNone(stage2.infer_language("/news/et/test", "/fr/news"))

    def test_dedup_and_query_normalization(self):
        rows, _ = discover(
            context(),
            {
                "/et/uudised": """
            <a href="http://www.agency.ee/uudised/x/?b=2&amp;utm_source=a&amp;a=1#title">Esimene</a>
            <a href="https://agency.ee/uudised/x?gclid=1&amp;a=1&amp;b=2&amp;fbclid=1">Teine</a>
            <a href="/uudised/x?mc_cid=c&amp;mc_eid=e&amp;_ga=1&amp;UTM_Campaign=abc&amp;b=2&amp;a=1"></a>
            <a href="/uudised/x?b=3&amp;a=1">Kolmas</a>
            <a href="https://other.ee/news/123">Other</a>"""
            },
        )
        self.assertEqual(
            [r["url"] for r in rows],
            [
                BASE + "/uudised/x?a=1&b=2",
                BASE + "/uudised/x?a=1&b=3",
            ],
        )
        self.assertEqual(rows[0]["discovered_title"], "Esimene")
        self.assertEqual(rows[0]["discovered_language"], "et")


class ListingTests(unittest.TestCase):
    def test_html_pagers_loop_and_limits(self):
        pages = {
            "/et/uudised": """
                <link rel="next" href="?page=1">
                <a href="/et/uudised/one">Esimene <b>uudis</b></a>
                <a href="/other?page=2">Other</a>
                <a rel="next" href="https://external.ee/news">External</a>
                <a href="?page=1#top">2</a>""",
            "/et/uudised?page=1": """
                <a rel="nofollow next" href="?page=2">Järgmine</a>
                <a href="/et/uudised/two">Teine</a>""",
            "/et/uudised?page=2": """
                <a href="?page=1">Previous</a><a href="?page=3">Next</a>""",
            "/et/uudised?page=3": """
                <a href="?page=2">Previous</a><a href="/et/uudised/three">Kolmas</a>""",
        }
        rows, visited = discover(context(), pages)
        self.assertEqual(visited, [BASE + path for path in pages])
        self.assertEqual(
            [r["discovered_title"] for r in rows], ["Esimene uudis", "Teine", "Kolmas"]
        )
        rows, visited = discover(context(), pages, max_pages=2)
        self.assertEqual(len(visited), 2)
        self.assertEqual(len(rows), 2)

    def test_missing_stage_one_items_and_errors(self):
        ctx = context(
            latest_items=[
                {"url": "/et/uudised/one", "title": "Saved", "published_at": "2025-01-01"},
                {"url": "/en/news/two", "title": " Extra "},
                {"url": "/et/uudised/pressiteated"},
                {"url": "/et/uudised/file.pdf"},
                {"url": "https://other.ee/news/unrelated"},
            ]
        )
        rows, _ = discover(ctx, {"/et/uudised": '<a href="/et/uudised/one">Live</a>'})
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["discovery_method"], "html_listing_links")
        self.assertEqual(rows[0]["discovered_title"], "Live")
        self.assertEqual(rows[0]["discovered_published_at"], "2025-01-01")
        self.assertEqual(rows[1]["discovery_method"], "source_discovery_latest_items")
        self.assertEqual(rows[1]["discovered_language"], "en")
        rows, _ = discover(ctx, {"/et/uudised": requests.Timeout("offline")})
        self.assertEqual(rows[0]["_error"], "offline")
        self.assertEqual([row["discovered_title"] for row in rows[1:]], ["Saved", "Extra"])

    def test_route_limit_applies_to_listing_and_fallback(self):
        ctx = context(latest_items=[{"url": "/news/extra"}])
        pages = {
            "/et/uudised": """
                <a href="/news/one">One</a>
                <a href="/news/two">Two</a>
                <a rel="next" href="?page=2">More</a>"""
        }
        rows, visited = discover(ctx, pages, max_urls_per_route=1)
        self.assertEqual([row["url"] for row in rows], [BASE + "/news/one"])
        self.assertEqual(visited, [ctx.route_url])

    def test_optional_probe(self):
        pages = {
            "/otsing?q=test": '<a href="/uudised/live">News</a>',
            "/otsing?q=test&_format=json": requests.HTTPError("404"),
        }
        ctx = context("/otsing?q=test")
        rows, visited = discover(ctx, pages)
        self.assertEqual(len(visited), 2)
        self.assertEqual([r["url"] for r in rows], [BASE + "/uudised/live"])
        pages["/otsing?q=test&_format=json"] = (
            "application/json",
            '{"data":[{"path":"/uudised/json"}]}',
        )
        rows, _ = discover(ctx, pages)
        self.assertEqual(rows[1]["discovery_method"], "vportal_search_api")


class FeedTests(unittest.TestCase):
    def test_rss_cdata_legacy_encoding_and_nonstandard_links(self):
        text = """<?xml version="1.0" encoding="windows-1257"?>
            <rss version="2.0"><channel>
            <item><title><![CDATA[Õun & Jõgi]]></title><link>https://agency.ee/slug/</link>
            <pubDate>Mon, 25 May 2026 22:28:24 +0300</pubDate></item>
            <item><link>https://agency.ee/</link></item><item><link>/news/pressiteated</link></item>
            <item><link>/media/pdf.pdf</link></item></channel></rss>"""
        body = stage2.decode_body(text.encode("windows-1257"), "application/rss+xml")
        rows, _ = discover(context("/rss", access_method="rss"), {"/rss": body})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["url"], BASE + "/slug")
        self.assertEqual(rows[0]["discovered_title"], "Õun & Jõgi")
        self.assertEqual(rows[0]["discovered_published_at"], "Mon, 25 May 2026 22:28:24 +0300")

    def test_atom_alternate_bom_and_fallback(self):
        atom = """\ufeff<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>  Täna  &amp; homme </title><link rel="self" href="/api/1"/>
          <link rel="alternate" href="/ru/detail?id=1"/>
          <updated>2025-02-01</updated><published>2025-01-01</published></entry></feed>"""
        expected = [
            {"title": "Täna & homme", "url": BASE + "/ru/detail?id=1", "published_at": "2025-01-01"}
        ]
        self.assertEqual(list(stage2.parse_feed(atom, BASE + "/atom")), expected)
        with patch.object(stage2.feedparser, "parse", side_effect=ValueError("broken parser")):
            self.assertEqual(list(stage2.parse_feed(atom, BASE + "/atom")), expected)

    def test_malformed_rss_and_failed_feed_fallback(self):
        feed = "<rss><channel><item><title>Õun & pirn</title><link>/story</link></item></channel></rss>"
        rows, _ = discover(context("/feed", "rss"), {"/feed": feed})
        self.assertEqual(rows[0]["discovered_title"], "Õun & pirn")
        ctx = context("/feed", "rss", latest_items=[{"url": "/story"}, {"url": "/et/"}])
        rows, _ = discover(ctx, {"/feed": requests.ConnectionError("error")})
        self.assertEqual([r["url"] for r in rows[1:]], [BASE + "/story"])


class SitemapTests(unittest.TestCase):
    def test_recursive_index_order_limits_and_cycles(self):
        maps = {
            "/root.xml": """<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
                <sitemap><loc>/old.xml</loc><lastmod>2023-01-01</lastmod></sitemap>
                <sitemap><loc>/new.xml</loc><lastmod>2026-01-01</lastmod></sitemap>
                </sitemapindex>""",
            "/new.xml": """<sitemapindex><sitemap><loc>/root.xml</loc></sitemap>
                <sitemap><loc>/nested.xml</loc></sitemap></sitemapindex>""",
            "/nested.xml": """<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
                <url><loc>/uudised/one</loc><lastmod>2024-01-01</lastmod></url>
                <url><loc>/uudised/kontakt</loc></url><url><loc>/about</loc></url>
                <url><loc>/uudised/two</loc><lastmod>2026-01-01</lastmod></url></urlset>""",
            "/old.xml": """<urlset><url><loc>/uudised/three</loc><lastmod>2025-01-01</lastmod></url>
                <url><loc>/uudised/undated</loc></url></urlset>""",
        }
        rows, visited = discover(context("/root.xml"), maps, max_urls_per_route=0)
        self.assertEqual(visited, [BASE + path for path in maps])
        self.assertEqual(
            [r["discovered_modified_at"] for r in rows],
            ["2026-01-01", "2025-01-01", "2024-01-01", None],
        )
        self.assertTrue(all(r["discovered_published_at"] is None for r in rows))
        self.assertTrue(all(r["discovery_method"] == "xml_sitemap" for r in rows))
        rows, visited = discover(
            context("/root.xml", access_method="sitemap"),
            maps,
            max_sitemaps_per_route=3,
            max_urls_per_route=1,
        )
        self.assertEqual(visited, [BASE + path for path in list(maps)[:3]])
        self.assertEqual([r["url"] for r in rows], [BASE + "/uudised/two"])

    def test_failed_child_does_not_skip_other_children(self):
        maps = {
            "/root.xml": """<sitemapindex>
              <sitemap><loc>/broken.xml</loc></sitemap>
              <sitemap><loc>/ok.xml</loc></sitemap>
              </sitemapindex>""",
            "/broken.xml": requests.HTTPError("503"),
            "/ok.xml": "<urlset><url><loc>/uudised/good</loc></url></urlset>",
        }
        rows, _ = discover(context("/root.xml", "sitemap"), maps)
        self.assertEqual(rows[0]["_candidate"], BASE + "/broken.xml")
        self.assertEqual(rows[1]["url"], BASE + "/uudised/good")

    def test_late_newest_and_duplicate_dates(self):
        body = (
            "<urlset>"
            + "".join(
                f"<url><loc>/news/item-{i}</loc><lastmod>2026-01-{i:02}</lastmod></url>"
                for i in range(1, 21)
            )
            + "<url><loc>/news/item-19?utm_x=y</loc><lastmod>2026-02-01</lastmod></url></urlset>"
        )
        rows, _ = discover(context("/map", "sitemap"), {"/map": body}, max_urls_per_route=2)
        self.assertEqual([r["url"] for r in rows], [BASE + "/news/item-19", BASE + "/news/item-20"])
        self.assertEqual(rows[0]["discovered_modified_at"], "2026-02-01")
        self.assertIsNone(rows[0]["discovered_published_at"])

    def test_sitemap_rejects_unrelated_domains_and_prefers_later_undated_children(self):
        maps = {
            "/root.xml": "<sitemapindex>"
            + "".join(f"<sitemap><loc>/child-{i}.xml</loc></sitemap>" for i in range(1, 6))
            + "</sitemapindex>",
            "/child-5.xml": """<urlset>
                <url><loc>https://agency.ee/uudised/newest-item</loc><lastmod>2026-12-20</lastmod></url>
                <url><loc>https://unrelated.ee/news/outside</loc><lastmod>2026-12-21</lastmod></url>
            </urlset>""",
            "/child-4.xml": "<urlset><url><loc>https://agency.ee/uudised/older-item</loc><lastmod>2026-12-10</lastmod></url></urlset>",
        }
        ctx = context(
            "/root.xml",
            "sitemap",
            latest_items=[
                {
                    "title": "Stage 1 newest",
                    "url": BASE + "/uudised/stage1-newest",
                    "published_at": "",
                    "modified_at": "2026-12-24",
                }
            ],
        )
        rows, visited = discover(ctx, maps, max_sitemaps_per_route=3, max_urls_per_route=2)
        self.assertEqual(visited, [BASE + "/root.xml", BASE + "/child-5.xml", BASE + "/child-4.xml"])
        # Unrelated domain is dropped; Stage 1 sample merged BEFORE truncation keeps newest!
        self.assertEqual(
            [r["url"] for r in rows],
            [BASE + "/uudised/stage1-newest", BASE + "/uudised/newest-item"],
        )

    def test_merge_preserves_feed_provenance_and_prefers_feed_metadata(self):
        rows: dict[str, dict] = {}
        stage2.merge_row(
            rows,
            {
                "url": BASE + "/uudised/story",
                "source_domain": "agency.ee",
                "source_name": "Agency",
                "route_url": BASE + "/sitemap.xml",
                "route_type": "sitemap",
                "discovered_title": "story",
                "discovered_published_at": None,
                "discovered_modified_at": "2026-12-24",
                "discovered_language": "et",
                "discovered_at": "2026-12-25T00:00:00+00:00",
                "discovery_method": "xml_sitemap",
            },
        )
        stage2.merge_row(
            rows,
            {
                "url": BASE + "/uudised/story",
                "source_domain": "agency.ee",
                "source_name": "Agency",
                "route_url": BASE + "/rss.xml",
                "route_type": "rss",
                "discovered_title": "Real RSS Headline",
                "discovered_published_at": "2026-12-20T10:00:00+02:00",
                "discovered_modified_at": None,
                "discovered_language": "et",
                "discovered_at": "2026-12-25T00:00:00+00:00",
                "discovery_method": "rss_feed",
                "feed_urls": [BASE + "/rss.xml"],
            },
        )
        merged = next(iter(rows.values()))
        self.assertEqual(merged["feed_urls"], [BASE + "/rss.xml"])
        self.assertEqual(merged["discovered_title"], "Real RSS Headline")
        self.assertEqual(merged["discovered_published_at"], "2026-12-20T10:00:00+02:00")
        self.assertEqual(merged["discovered_modified_at"], "2026-12-24")

    def test_shared_article_rules_parity_and_query_permalink(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "finding-sources"))
        import ps_parsing  # noqa: PLC0415

        cases = [
            ("/uudised-ja-teated/linna-uus-kava", False, True),
            ("/uudised-ja-pressiteated/linna-uus-kava", False, True),
            ("/press-releases/our-plan", False, True),
            ("/et/node/1234", False, True),
            ("/uudised/statistika", False, False),
            ("/uudised/lobistidega-kohtumised", False, False),
            ("/?p=234", True, True),
        ]
        for path, is_feed, expected in cases:
            url = BASE + path
            self.assertEqual(stage2.looks_like_article(url, feed=is_feed), expected, url)
            self.assertEqual(ps_parsing.looks_like_article_item(url, feed=is_feed), expected, url)

    def test_huge_retry_after_is_clamped_without_overflow(self):
        self.assertEqual(stage2.retry_after("99999999999"), stage2.MAX_RETRY_AFTER)

    def test_select_diverse_rows_round_robin_and_per_source_limit(self):
        rows = [
            {"url": "https://a.ee/uudised/1", "source_domain": "a.ee"},
            {"url": "https://a.ee/uudised/2", "source_domain": "a.ee"},
            {"url": "https://a.ee/uudised/3", "source_domain": "a.ee"},
            {"url": "https://b.ee/uudised/1", "source_domain": "b.ee"},
            {"url": "https://b.ee/uudised/2", "source_domain": "b.ee"},
            {"url": "https://c.ee/uudised/1", "source_domain": "c.ee"},
        ]
        selected = stage2.select_diverse_rows(rows, limit=4, limit_per_source=2)
        self.assertEqual(
            [r["url"] for r in selected],
            [
                "https://a.ee/uudised/1",
                "https://b.ee/uudised/1",
                "https://c.ee/uudised/1",
                "https://a.ee/uudised/2",
            ],
        )


def response(status=200, **headers):
    result = requests.Response()
    result.status_code = status
    result.url = BASE + "/news"
    result.headers.update(headers)
    result._content = "Õigus".encode()
    return result


class HttpTests(unittest.TestCase):
    def test_route_deadline_bounds_retries_and_exports_diagnostics(self):
        now = [0.0]

        def advance(delay):
            now[0] += delay

        def slow_get(url, timeout, **kwargs):
            self.assertLessEqual(timeout.total, 5 - now[0])
            now[0] += 1.5
            return response(503)

        with (
            patch.object(stage2.time, "monotonic", side_effect=lambda: now[0]),
            patch.object(stage2.time, "sleep", side_effect=advance),
            patch.object(requests.Session, "get", side_effect=slow_get) as get,
        ):
            rows, errors = stage2.extract_routes(
                [context("/rss", "rss", latest_items=[{"url": "/node/14235"}])],
                workers=1, delay=0, timeout=25, route_timeout=5,
                max_pages=5, max_sitemaps_per_route=5, max_urls_per_route=5,
            )
        self.assertEqual(get.call_count, 2)
        self.assertEqual(rows[0]["url"], BASE + "/node/14235")
        self.assertIn("deadline", errors[0]["message"])
        self.assertEqual(errors[0]["duration_seconds"], 4)
        self.assertEqual(errors[0]["status"], 503)
        self.assertEqual(errors[0]["attempts"], 2)

    def test_retry_after_beyond_deadline_does_not_block_worker(self):
        client = stage2.HttpClient(0)
        with (
            patch.object(stage2.time, "sleep") as sleep,
            patch.object(requests.Session, "get", return_value=response(429, **{"Retry-After": "60"})) as get,
        ):
            first, = stage2.discover_route(context("/rss", "rss"), 25, client=client)
            second, = stage2.discover_route(context("/rss", "rss"), 25, client=client)
        self.assertEqual((first["status"], first["attempts"]), (429, 1))
        self.assertEqual(second["attempts"], 0)
        self.assertEqual(get.call_count, 1)
        sleep.assert_not_called()

    def test_route_budget_is_shared_across_pages(self):
        now = [0.0]
        budgets = []

        def page(url, timeout, *, budget):
            budgets.append(timeout)
            now[0] += 3
            return url, "text/html", '<a href="?page=2" rel="next">Next</a>'

        with (
            patch.object(stage2.time, "monotonic", side_effect=lambda: now[0]),
            patch.object(stage2, "fetch", side_effect=page),
        ):
            rows = list(stage2.discover_route(context(), 25, route_timeout=5))
        self.assertEqual(budgets, [5, 2])
        self.assertIn("deadline", rows[0]["_error"])

    def test_non_retryable(self):
        for status in (400, 401, 403, 404, 410):
            with (
                self.subTest(status=status),
                patch.object(requests.Session, "get", return_value=response(status)) as get,
            ):
                with self.assertRaises(requests.HTTPError):
                    stage2.HttpClient(0).fetch(BASE)
                self.assertEqual(get.call_count, 1)

    @patch.object(stage2.time, "sleep")
    def test_retry_after_and_transient_errors(self, sleep):
        for status in (429, 500, 502, 503, 504):
            with (
                self.subTest(status=status),
                patch.object(
                    requests.Session,
                    "get",
                    side_effect=[
                        response(status, **{"Retry-After": "4"}),
                        requests.Timeout(),
                        response(),
                    ],
                ) as get,
            ):
                self.assertEqual(stage2.HttpClient(0).fetch(BASE)[2], "Õigus")
                self.assertEqual(get.call_count, 3)
                self.assertEqual(sleep.call_args_list, [call(4), call(2)])
                sleep.reset_mock()

    @patch.object(stage2.time, "sleep")
    def test_retry_exhaustion_and_http_date(self, sleep):
        with patch.object(stage2.time, "time", return_value=0):
            self.assertEqual(stage2.retry_after("Thu, 01 Jan 1970 00:00:10 GMT"), 10)
        with patch.object(requests.Session, "get", return_value=response(503)) as get:
            with self.assertRaises(requests.HTTPError):
                stage2.HttpClient(0).fetch(BASE)
            self.assertEqual(get.call_count, 3)
            self.assertEqual(sleep.call_args_list, [call(1), call(2)])

    def test_domain_delay(self):
        client = stage2.HttpClient(1)
        with (
            patch.object(stage2.time, "monotonic", return_value=10),
            patch.object(stage2.time, "sleep") as sleep,
            patch.object(requests.Session, "get", return_value=response()),
        ):
            for url in (BASE, "https://elsewhere.ee", "http://www.agency.ee/et"):
                client.fetch(url)
            sleep.assert_called_once_with(1)

    def test_charsets(self):
        text = '<meta charset="windows-1257">Pääste ja õigus'
        self.assertEqual(stage2.decode_body(text.encode("cp1257"), "text/html"), text)
        self.assertEqual(stage2.decode_body(text.encode(), 'text/html; charset="utf-8"'), text)
        self.assertEqual(stage2.decode_body("õäöü".encode(), "text/html"), "õäöü")


class CliTests(unittest.TestCase):
    def test_parallel_domains_deterministic_merge_and_errors(self):
        barrier = threading.Barrier(2, timeout=5)

        def fetch(url, timeout, *, budget):
            if url.endswith("/news"):
                barrier.wait()
            if url.endswith("/bad"):
                raise requests.HTTPError("404")
            href = "http://www.agency.ee/news/one" if url == BASE + "/news" else "/news/one"
            return url, "text/html", f'<a href="{href}">Article</a>'

        routes = [
            {"url": url}
            for url in (BASE + "/news", "https://other.ee/news", BASE + "/bad", BASE + "/second")
        ]
        with tempfile.TemporaryDirectory() as directory:
            sources, output, errors = (Path(directory) / name for name in ("in", "out", "errors"))
            sources.write_text(json.dumps({"sources": [{"articles_news_routes": routes}]}))
            args = [
                "stage2",
                "--sources",
                str(sources),
                "--output",
                str(output),
                "--errors",
                str(errors),
                "--workers",
                "2",
                "--delay",
                "0",
            ]
            with (
                patch.object(sys, "argv", args),
                patch.object(stage2.HttpClient, "fetch", side_effect=fetch),
            ):
                self.assertEqual(stage2.main(), 0)
            rows = json.loads(output.read_text())
            self.assertEqual(
                [row["url"] for row in rows], [BASE + "/news/one", "https://other.ee/news/one"]
            )
            self.assertEqual(rows[0]["route_url"], BASE + "/news")
            self.assertEqual(json.loads(errors.read_text())[0]["candidate_url"], BASE + "/bad")


if __name__ == "__main__":
    unittest.main()
