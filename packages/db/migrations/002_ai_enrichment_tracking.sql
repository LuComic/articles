ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS enriched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS enrichment_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS enrichment_error TEXT,
  ADD COLUMN IF NOT EXISTS enrichment_model TEXT;

CREATE INDEX IF NOT EXISTS idx_articles_enrichment_queue
  ON articles (enrichment_attempts, published_at DESC NULLS LAST, id DESC)
  WHERE embedding IS NULL;

CREATE INDEX IF NOT EXISTS idx_articles_enriched_at
  ON articles (enriched_at DESC) WHERE enriched_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_events_user_article_type
  ON user_events (user_id, article_id, event_type);
