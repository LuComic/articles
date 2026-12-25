from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Optional, Set

SCRIPT_VERSION = "0.2"
DEFAULT_UA = "PublicSectorSourceDiscoveryBot/0.2 (+contact@example.com)"

BAD_DOMAINS = (
    "facebook.com",
    "twitter.com",
    "x.com",
    "instagram.com",
    "linkedin.com",
    "youtube.com",
    "youtu.be",
)

ARTICLE_ROUTE_TYPES = {
    "news",
    "press_releases",
    "public_notices",
    "rss",
    "atom",
    "sitemap",
}

KEYWORDS = [
    "uudised",
    "uudis",
    "pressiteated",
    "pressiteade",
    "teated",
    "teadaanded",
    "ametlikud teadaanded",
    "aktuaalne",
    "artiklid",
    "uriotsing",
    "meediale",
    "kommunikatsioon",
    "dokumendid",
    "dokumendiregister",
    "kaasamine",
    "avalikud arutelud",
    "hanked",
    "riigihanked",
    "planeeringud",
    "toetused",
    "konkursid",
    "istungid",
    "otsused",
    "news",
    "press",
    "media",
    "notices",
    "announcements",
    "documents",
    "procurement",
    "tenders",
    "consultation",
    "public consultation",
    "planning",
    "grants",
    "decisions",
]

SOFT_404_PATTERNS = (
    "lehekülge ei leitud",
    "lehte ei leitud",
    "page not found",
    "404 not found",
    "not-found",
)

INVALID_CONTENT_TYPES = (
    "image/",
    "video/",
    "audio/",
    "font/",
    "application/octet-stream",
)

KNOWN_PATHS = [
    "/uudised",
    "/et/uudised",
    "/et/uudised-ja-kontakt/uudised",
    "/uudised-ja-kontakt/uudised",
    "/uudised-ja-teated",
    "/et/uudised-ja-teated",
    "/meedia/uudised",
    "/et/meedia/uudised",
    "/et/aktuaalne",
    "/et/teated",
    "/et/uudised/pressiteated",
    "/uudised/pressiteated",
    "/artiklid",
    "/otsing?type=Uudis",
    "/otsing?filters%5Btype%5D=Uudis",
    "/avalik/uriotsing",
    "/ministeerium-uudised-ja-kontakt/uudised",
    "/ministeerium-uudised-ja-kontakt/uudised/pressiteated",
    "/ministeerium-uudised-ja-kontakt/uudised/koned",
    "/ministeerium-uudised-ja-kontakt/uudised/statistika",
    "/ministeerium-uudised-ja-kontakt/uudised/lobistidega-kohtumised",
    "/ministeerium-uudised-ja-kontakt/pressiteated",
    "/uudised-ja-pressiteated",
    "/et/uudised-ja-pressiteated",
    "/uudised-ja-pressiinfo/uudised",
    "/uudised-ja-pressiinfo/pressiteated",
    "/pressiteated",
    "/et/pressiteated",
    "/meediale",
    "/et/meediale",
    "/news",
    "/press",
    "/teated",
    "/teadaanded",
    "/aktuaalne",
    "/feed",
    "/rss",
    "/rss.xml",
    "/et/rss.xml",
    "/uudised/rss",
    "/rss/uudised",
    "/atom.xml",
]

SITEMAP_PATHS = ["/sitemap.xml", "/sitemap_index.xml"]

CMS_PATHS = ["/wp-json/wp/v2/posts", "/jsonapi"]

CURATED_PUBLIC_SECTOR_SOURCES = [
    ("Vabariigi Valitsus", "https://www.valitsus.ee", "government"),
    ("Rahandusministeerium", "https://www.fin.ee", "ministry"),
    ("Justiits- ja Digiministeerium", "https://www.justdigi.ee", "ministry"),
    ("Regionaal- ja Põllumajandusministeerium", "https://www.agri.ee", "ministry"),
    ("Kaitseministeerium", "https://www.kaitseministeerium.ee", "ministry"),
    ("Kliimaministeerium", "https://www.kliimaministeerium.ee", "ministry"),
    ("Kultuuriministeerium", "https://www.kul.ee", "ministry"),
    ("Siseministeerium", "https://www.siseministeerium.ee", "ministry"),
    ("Sotsiaalministeerium", "https://www.sm.ee", "ministry"),
    ("Haridus- ja Teadusministeerium", "https://www.hm.ee", "ministry"),
    ("Välisministeerium", "https://www.vm.ee", "ministry"),
    ("Majandus- ja Kommunikatsiooniministeerium", "https://www.mkm.ee", "ministry"),
    ("Riigi Infosüsteemi Amet", "https://www.ria.ee", "agency"),
    ("Politsei- ja Piirivalveamet", "https://www.politsei.ee", "agency"),
    ("Päästeamet", "https://www.rescue.ee", "agency"),
    ("Terviseamet", "https://www.terviseamet.ee", "agency"),
    ("Maksu- ja Tolliamet", "https://www.emta.ee", "agency"),
    ("Transpordiamet", "https://www.transpordiamet.ee", "agency"),
    ("Statistikaamet", "https://www.stat.ee", "agency"),
    ("Keskkonnaamet", "https://www.keskkonnaamet.ee", "agency"),
    ("Maa- ja Ruumiamet", "https://maaruum.ee", "agency"),
    ("Tarbijakaitse ja Tehnilise Järelevalve Amet", "https://www.ttja.ee", "agency"),
    ("Konkurentsiamet", "https://www.konkurentsiamet.ee", "agency"),
    ("Riigikogu", "https://www.riigikogu.ee", "parliament"),
    ("Vabariigi President", "https://president.ee", "president"),
    ("Õiguskantsler", "https://www.oiguskantsler.ee", "constitutional"),
    ("Riigikontroll", "https://www.riigikontroll.ee", "constitutional"),
    ("Riigikohus", "https://www.riigikohus.ee", "judiciary"),
    ("Eesti Kohtud", "https://www.kohus.ee", "judiciary"),
    ("Prokuratuur", "https://www.prokuratuur.ee", "agency"),
    ("Eesti Pank", "https://www.eestipank.ee", "central_bank"),
    ("Valimised", "https://www.valimised.ee", "elections"),
    ("Eesti Rahvusringhääling", "https://www.err.ee", "public_broadcaster"),
    ("Kaitsevägi", "https://mil.ee", "agency"),
    ("Kaitseliit", "https://www.kaitseliit.ee", "agency"),
    ("Kaitsepolitseiamet", "https://kapo.ee", "agency"),
    ("Ravimiamet", "https://www.ravimiamet.ee", "agency"),
    ("Põllumajandus- ja Toiduamet", "https://pta.agri.ee", "agency"),
    (
        "Põllumajanduse Registrite ja Informatsiooni Amet",
        "https://www.pria.ee",
        "agency",
    ),
    ("Sotsiaalkindlustusamet", "https://sotsiaalkindlustusamet.ee", "agency"),
    ("Eesti Töötukassa", "https://www.tootukassa.ee", "agency"),
    ("Tervisekassa", "https://tervisekassa.ee", "agency"),
    ("Tööinspektsioon", "https://www.ti.ee", "agency"),
    ("Andmekaitse Inspektsioon", "https://www.aki.ee", "agency"),
    ("Muinsuskaitseamet", "https://www.muinsuskaitseamet.ee", "agency"),
    ("Haridus- ja Noorteamet", "https://harno.ee", "agency"),
    ("Riigimetsa Majandamise Keskus", "https://rmk.ee", "agency"),
    ("Keskkonnainvesteeringute Keskus", "https://kik.ee", "agency"),
    ("Finantsinspektsioon", "https://www.fi.ee", "agency"),
    ("Rahapesu Andmebüroo", "https://rahapesu.ee", "agency"),
    ("Tallinn", "https://www.tallinn.ee", "municipality"),
    ("Tartu", "https://www.tartu.ee", "municipality"),
    ("Pärnu", "https://parnu.ee", "municipality"),
    ("Narva", "https://www.narva.ee", "municipality"),
    ("Viljandi", "https://www.viljandi.ee", "municipality"),
    ("Rakvere", "https://rakvere.ee", "municipality"),
    ("Saaremaa vald", "https://www.saaremaavald.ee", "municipality"),
    ("Viimsi vald", "https://www.viimsivald.ee", "municipality"),
    ("Rae vald", "https://www.rae.ee", "municipality"),
    ("Tartu Ülikool", "https://ut.ee", "university"),
    ("Tallinna Tehnikaülikool", "https://taltech.ee", "university"),
    ("Tallinna Ülikool", "https://www.tlu.ee", "university"),
    ("Eesti Maaülikool", "https://www.emu.ee", "university"),
    ("Ametlikud Teadaanded", "https://www.ametlikudteadaanded.ee", "public_notices"),
    ("Riigihangete register", "https://riigihanked.riik.ee", "procurement"),
]


@dataclass
class Config:
    output: str = "public_sector_sources.json"
    max_domains: int = 0
    max_routes_per_domain: int = 0
    timeout: int = 15
    contact_email: str = "contact@example.com"
    e_business_register_file: Optional[str] = None
    e_business_register_url: Optional[str] = None
    task_sources_file: Optional[str] = None
    include_data_portal: bool = False
    include_riha: bool = True
    verbose: bool = False
    delay: float = 1.0


@dataclass
class OrganizationCandidate:
    name: str
    registry_code: Optional[str] = None
    type: Optional[str] = None
    parent: Optional[str] = None
    discovered_from: Set[str] = field(default_factory=set)
    raw_urls: Set[str] = field(default_factory=set)
    email: Optional[str] = None
    address: Optional[str] = None
    rank: Optional[int] = None


@dataclass
class LatestItem:
    title: str
    url: str
    published_at: str = ""
    modified_at: str = ""


@dataclass
class RouteCandidate:
    url: str
    route_type: str = "unknown"
    access_method: str = "unknown"
    http_status: Optional[int] = None
    robots_allowed: Optional[bool] = None
    title: str = ""
    detected_keywords: List[str] = field(default_factory=list)
    latest_items: List[LatestItem] = field(default_factory=list)
    last_checked_at: str = ""
    quality_score: int = 0
    quality_reasons: List[str] = field(default_factory=list)
    source_tags: Set[str] = field(default_factory=set)
    response_time: float = 0.0
    login_required: bool = False
    paywall_detected: bool = False
    valid: bool = False
    invalid_reason: str = ""


@dataclass
class SourceRecord:
    organization: OrganizationCandidate
    domain: str
    base_url: str
    https: bool
    confidence: float
    verified_by: Set[str] = field(default_factory=set)
    routes: List[RouteCandidate] = field(default_factory=list)
