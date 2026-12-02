-- Tables that were created by hand in Neon and are not part of the Drizzle schema.
-- Reconstructed from the code that reads/writes them; every statement is idempotent,
-- so running this against production changes nothing that already exists.
-- Apply on a NEW environment: psql "$DATABASE_URL" -f packages/database/sql/0001_google_ads_and_fx.sql

CREATE TABLE IF NOT EXISTS google_ads_auth (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  customer_id text NOT NULL,
  email text,
  encrypted_refresh_token text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  last_error text,
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, customer_id)
);

CREATE TABLE IF NOT EXISTS google_ads_daily_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  customer_id text NOT NULL,
  grain text NOT NULL CHECK (grain IN ('campaign_day','ad_day','keyword_day','search_term_day')),
  fact_key text NOT NULL,
  report_date date NOT NULL,
  campaign_id text NOT NULL,
  campaign_name text NOT NULL,
  ad_group_id text, ad_group_name text,
  ad_id text, ad_name text, creative_name text,
  keyword_text text, search_term text,
  format text, media_url text,
  currency text NOT NULL,
  spend numeric NOT NULL DEFAULT 0,
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  conversions numeric, conversion_value numeric, video_views bigint,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, customer_id, grain, fact_key)
);
CREATE INDEX IF NOT EXISTS google_ads_daily_facts_project_grain_date_idx
  ON google_ads_daily_facts (project_id, grain, report_date);

-- NBU exchange rates (also auto-created by apps/web/lib/fx.ts on first use).
CREATE TABLE IF NOT EXISTS fx_rates (
  currency text NOT NULL,
  rate_date date NOT NULL,
  uah_per_unit numeric(14,6) NOT NULL,
  source text NOT NULL DEFAULT 'nbu',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, rate_date)
);

-- Permanent creative previews (also auto-created on first use).
CREATE TABLE IF NOT EXISTS creative_images (
  media_asset_id uuid PRIMARY KEY REFERENCES media_assets(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  source_url text NOT NULL,
  content_type text NOT NULL,
  bytes bytea NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

-- View-only dashboard links (also auto-created on first use).
CREATE TABLE IF NOT EXISTS dashboard_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  encrypted_token text NOT NULL,
  label text NOT NULL,
  project_slugs text[] NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  view_count integer NOT NULL DEFAULT 0
);
