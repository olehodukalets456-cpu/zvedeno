import type { createDatabase } from "@zvedeno/database";

type Pool = ReturnType<typeof createDatabase>["pool"];

/** Saved custom dashboards: a named report configuration (URL query) shared by the workspace. */
export type ReportView = { id: string; name: string; query: string };

/** Query keys that describe a report; everything else (notices, sync results) is transient. */
export const VIEW_KEYS = new Set([
  "projects", "report", "group1", "group2", "group3", "group4", "view", "range", "from", "to",
  "source", "search", "cols", "sort", "order", "f"
]);

export function cleanViewQuery(raw: string): string {
  const input = new URLSearchParams(raw.replace(/^\?/, ""));
  const out = new URLSearchParams();
  for (const [key, value] of input) if (VIEW_KEYS.has(key) && value.length <= 300) out.append(key, value);
  return out.toString().slice(0, 4000);
}

let ready: Promise<void> | null = null;
export function ensureReportViewsTable(pool: Pool): Promise<void> {
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS report_views (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name text NOT NULL,
      query text NOT NULL,
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now()
    )`).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export async function listReportViews(pool: Pool, workspaceId: string): Promise<ReportView[]> {
  await ensureReportViewsTable(pool);
  const result = await pool.query<ReportView>(
    "SELECT id, name, query FROM report_views WHERE workspace_id = $1 ORDER BY created_at", [workspaceId]);
  return result.rows;
}

export async function createReportView(pool: Pool, workspaceId: string, userId: string, name: string, query: string): Promise<string> {
  await ensureReportViewsTable(pool);
  const result = await pool.query<{ id: string }>(
    "INSERT INTO report_views (workspace_id, name, query, created_by) VALUES ($1, $2, $3, $4) RETURNING id",
    [workspaceId, name, cleanViewQuery(query), userId]);
  return result.rows[0]!.id;
}

export async function deleteReportView(pool: Pool, workspaceId: string, id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  await ensureReportViewsTable(pool);
  await pool.query("DELETE FROM report_views WHERE workspace_id = $1 AND id = $2", [workspaceId, id]);
}

export async function getReportView(pool: Pool, workspaceId: string, id: string): Promise<ReportView | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  await ensureReportViewsTable(pool);
  const result = await pool.query<ReportView>(
    "SELECT id, name, query FROM report_views WHERE workspace_id = $1 AND id = $2", [workspaceId, id]);
  return result.rows[0] ?? null;
}
