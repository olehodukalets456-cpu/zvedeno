import { createHash, randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "@zvedeno/shared";
import type { createDatabase } from "@zvedeno/database";

type Pool = ReturnType<typeof createDatabase>["pool"];

/**
 * View-only links to the /dashboard report, like "anyone with the link can view"
 * in Google Sheets. The link is looked up by SHA-256 hash; the token is also kept
 * encrypted so the owner can copy the same link again later.
 */
export type DashboardShare = {
  id: string;
  workspaceId: string;
  label: string;
  projectSlugs: string[];
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastViewedAt: string | null;
  viewCount: number;
  url: string | null;
};

let ready: Promise<void> | null = null;
export function ensureSharesTable(pool: Pool): Promise<void> {
  ready ??= pool.query(`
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
    )`).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function shareUrl(origin: string, token: string): string {
  return new URL("/s/" + token, origin).toString();
}

export async function createShare(pool: Pool, input: {
  workspaceId: string; userId: string; label: string; projectSlugs: string[]; expiresInDays: number | null;
}): Promise<string> {
  await ensureSharesTable(pool);
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    `INSERT INTO dashboard_shares (workspace_id, token_hash, encrypted_token, label, project_slugs, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5::text[], $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END)`,
    [input.workspaceId, hash(token), encryptSecret(token), input.label, input.projectSlugs, input.userId, input.expiresInDays]
  );
  return token;
}

export async function listShares(pool: Pool, workspaceId: string, origin: string): Promise<DashboardShare[]> {
  await ensureSharesTable(pool);
  const rows = await pool.query<{
    id: string; workspace_id: string; label: string; project_slugs: string[]; encrypted_token: string;
    created_at: Date; expires_at: Date | null; revoked_at: Date | null; last_viewed_at: Date | null; view_count: number;
  }>("SELECT * FROM dashboard_shares WHERE workspace_id = $1 ORDER BY revoked_at NULLS FIRST, created_at DESC", [workspaceId]);
  return rows.rows.map((row) => {
    let url: string | null = null;
    try { url = shareUrl(origin, decryptSecret(row.encrypted_token)); } catch { url = null; }
    return {
      id: row.id, workspaceId: row.workspace_id, label: row.label, projectSlugs: row.project_slugs,
      createdAt: row.created_at.toISOString(), expiresAt: row.expires_at?.toISOString() ?? null,
      revokedAt: row.revoked_at?.toISOString() ?? null, lastViewedAt: row.last_viewed_at?.toISOString() ?? null,
      viewCount: row.view_count, url: row.revoked_at ? null : url
    };
  });
}

export async function revokeShare(pool: Pool, workspaceId: string, id: string): Promise<void> {
  await ensureSharesTable(pool);
  await pool.query("UPDATE dashboard_shares SET revoked_at = now() WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL", [id, workspaceId]);
}

/** Active share for a token, or null for unknown, revoked and expired links. */
export async function resolveShare(pool: Pool, token: string, countView = false): Promise<{ id: string; workspaceId: string; label: string; projectSlugs: string[] } | null> {
  if (!SHARE_TOKEN.test(token)) return null;
  await ensureSharesTable(pool);
  const rows = await pool.query<{ id: string; workspace_id: string; label: string; project_slugs: string[] }>(
    `SELECT id, workspace_id, label, project_slugs FROM dashboard_shares
     WHERE token_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [hash(token)]
  );
  const row = rows.rows[0];
  if (!row) return null;
  if (countView) {
    await pool.query("UPDATE dashboard_shares SET view_count = view_count + 1, last_viewed_at = now() WHERE id = $1", [row.id]).catch(() => undefined);
  }
  return { id: row.id, workspaceId: row.workspace_id, label: row.label, projectSlugs: row.project_slugs };
}
