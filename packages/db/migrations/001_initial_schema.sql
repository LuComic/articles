-- Enable pgvector for semantic similarity, clustering, and recommendations
CREATE EXTENSION IF NOT EXISTS vector;

-- Track applied SQL migrations
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Public-sector news sources (replaces public_sector_sources.json)
CREATE TABLE IF NOT EXISTS sources (
  id BIGSERIAL PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  organization_type TEXT,
  website TEXT,
  rank INTEGER,
  routes JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  last_discovered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Discovered article URLs & extraction queue (replaces news_urls.json)
CREATE TABLE IF NOT EXISTS discovered_urls (
  id BIGSERIAL PRIMARY KEY,
  source_id BIGINT REFERENCES sources(id) ON DELETE SET NULL,
  url TEXT NOT NULL UNIQUE,
  canonical_url TEXT,
  source_domain TEXT,
  source_name TEXT,
  route_url TEXT,
  route_type TEXT,
  feed_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  discovered_title TEXT,
  discovered_published_at TIMESTAMPTZ,
  discovered_modified_at TIMESTAMPTZ,
  discovered_language TEXT,
  discovery_method TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_discovered_urls_queue
  ON discovered_urls (status, next_retry_at, discovered_at)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_discovered_urls_source
  ON discovered_urls (source_id);

-- Extracted & enriched articles (served directly by apps/users)
CREATE TABLE IF NOT EXISTS articles (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT UNIQUE REFERENCES discovered_urls(id) ON DELETE SET NULL,
  source_id BIGINT REFERENCES sources(id) ON DELETE SET NULL,
  slug TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL UNIQUE,
  final_url TEXT,
  source_domain TEXT NOT NULL,
  source_name TEXT NOT NULL,
  title TEXT NOT NULL,
  lead TEXT,
  summary TEXT NOT NULL,
  author TEXT,
  body_text TEXT NOT NULL,
  body_markdown TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}'::text[],
  language TEXT,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  image_url TEXT,
  links JSONB NOT NULL DEFAULT '[]'::jsonb,
  topic_slug TEXT NOT NULL,
  topic_label TEXT NOT NULL,
  read_minutes INTEGER NOT NULL DEFAULT 1,
  published_at TIMESTAMPTZ,
  modified_at TIMESTAMPTZ,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  extraction_method TEXT,
  extraction_confidence TEXT,
  content_hash TEXT,
  -- AI enrichment & pgvector columns (populated by future enrichment worker)
  ai_summary TEXT,
  keywords TEXT[] NOT NULL DEFAULT '{}'::text[],
  entities JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding vector(1536),
  cluster_id UUID,
  -- Full-text search vector (language-agnostic 'simple' works reliably for Estonian + English)
  search_tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(source_name, '') || ' ' || coalesce(topic_label, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(lead, '')), 'C') ||
    setweight(to_tsvector('simple', coalesce(body_text, '')), 'D')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_articles_published_at
  ON articles (published_at DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS idx_articles_topic_published
  ON articles (topic_slug, published_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_articles_search_tsv
  ON articles USING GIN (search_tsv);

CREATE INDEX IF NOT EXISTS idx_articles_cluster_id
  ON articles (cluster_id)
  WHERE cluster_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_articles_embedding_hnsw
  ON articles USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

-- Crawl & worker run telemetry
CREATE TABLE IF NOT EXISTS crawl_runs (
  id BIGSERIAL PRIMARY KEY,
  job_type TEXT NOT NULL CHECK (job_type IN ('sources', 'urls', 'sync', 'extract', 'enrich')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  items_ok INTEGER NOT NULL DEFAULT 0,
  items_failed INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT
);

CREATE INDEX IF NOT EXISTS idx_crawl_runs_recent
  ON crawl_runs (job_type, started_at DESC);

-- Personalization & recommendation tables (ready for future user features)
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID PRIMARY KEY,
  followed_topics TEXT[] NOT NULL DEFAULT '{}'::text[],
  followed_keywords TEXT[] NOT NULL DEFAULT '{}'::text[],
  interest_embedding vector(1536),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_events (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  article_id BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('click', 'read', 'bookmark', 'dismiss')),
  dwell_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_events_user_recent
  ON user_events (user_id, created_at DESC);
