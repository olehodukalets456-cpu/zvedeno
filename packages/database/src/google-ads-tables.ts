import type { Pool } from "pg";

/**
 * The Google Ads tables were once created by hand in Neon and are missing in the
 * current database. Every reader/writer calls this first: CREATE IF NOT EXISTS
 * only, never drops or alters anything that exists. Mirrors sql/0001_*.sql.
 */
let ready: Promise<void> | null = null;

export function ensureGoogleAdsTables(pool: Pool): Promise<void> {
  ready ??= pool.query(`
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
      grain text NOT NULL,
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
    CREATE TABLE IF NOT EXISTS google_ads_status (
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      customer_id text NOT NULL,
      level text NOT NULL,
      entity_id text NOT NULL,
      status text NOT NULL,
      extra text,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, customer_id, level, entity_id)
    );
  `).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}
