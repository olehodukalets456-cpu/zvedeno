import { NextRequest, NextResponse } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { LOOQME_META_ACCOUNT_ID, LOOQME_PROJECTS } from "@zvedeno/classification";
import { currentWorkspaceUser } from "../../../../lib/auth/workspace-user";

/**
 * Zvedeno is LOOQME-only. Owner-only, one-off cleanup:
 *   GET  → dry run: what would be removed.
 *   POST {confirm: "DELETE"} → deletes every project of this workspace that is
 *        not a LOOQME project (cascades to its facts, assets, recipes, runs) and
 *        the campaigns/ad sets/ads imported from non-LOOQME ad accounts.
 * LOOQME projects (linked to the LOOQME ad account or using a LOOQME slug) are kept.
 */
export const dynamic = "force-dynamic";

const LOOQME_ACCOUNT_IDS = [LOOQME_META_ACCOUNT_ID, LOOQME_META_ACCOUNT_ID.replace(/^act_/, "")];
const LOOQME_SLUGS = LOOQME_PROJECTS.map((project) => project.slug);

const NON_LOOQME_PROJECTS = `
  SELECT p.id, p.name, p.slug, p.archived,
         COALESCE(string_agg(DISTINCT a.external_account_id, ', '), '') AS accounts,
         (SELECT count(*) FROM daily_insights d WHERE d.project_id = p.id)::int AS facts
  FROM projects p
  LEFT JOIN project_ad_accounts pa ON pa.project_id = p.id
  LEFT JOIN ad_accounts a ON a.id = pa.ad_account_id
  WHERE p.workspace_id = $1
    AND p.slug <> ALL($2::text[])
    AND NOT EXISTS (
      SELECT 1 FROM project_ad_accounts pa2
      JOIN ad_accounts a2 ON a2.id = pa2.ad_account_id
      WHERE pa2.project_id = p.id AND a2.external_account_id = ANY($3::text[])
    )
  GROUP BY p.id
  ORDER BY p.name`;

const NON_LOOQME_CAMPAIGNS = `
  SELECT count(*)::int AS campaigns FROM campaigns c
  JOIN ad_accounts a ON a.id = c.ad_account_id
  WHERE c.workspace_id = $1 AND a.external_account_id <> ALL($2::text[])`;

async function owner() {
  const user = await currentWorkspaceUser();
  return user?.role === "owner" ? user : null;
}

export async function GET() {
  const user = await owner();
  if (!user) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const { pool } = createDatabase();
  try {
    const projects = await pool.query(NON_LOOQME_PROJECTS, [user.workspaceId, LOOQME_SLUGS, LOOQME_ACCOUNT_IDS]);
    const campaigns = await pool.query(NON_LOOQME_CAMPAIGNS, [user.workspaceId, LOOQME_ACCOUNT_IDS]);
    const kept = await pool.query(
      "SELECT name, slug FROM projects WHERE workspace_id = $1 AND NOT (id = ANY($2::uuid[])) ORDER BY name",
      [user.workspaceId, projects.rows.map((row) => row.id)]
    );
    return NextResponse.json({ ok: true, remove: projects.rows, campaigns: campaigns.rows[0]?.campaigns ?? 0, keep: kept.rows });
  } finally {
    await pool.end();
  }
}

export async function POST(request: NextRequest) {
  const user = await owner();
  if (!user) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { confirm?: string };
  if (body.confirm !== "DELETE") return NextResponse.json({ ok: false, error: "confirm_required" }, { status: 400 });

  const { pool } = createDatabase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const projects = await client.query<{ id: string; name: string }>(NON_LOOQME_PROJECTS, [user.workspaceId, LOOQME_SLUGS, LOOQME_ACCOUNT_IDS]);
    const ids = projects.rows.map((row) => row.id);
    const deletedProjects = ids.length
      ? (await client.query("DELETE FROM projects WHERE workspace_id = $1 AND id = ANY($2::uuid[])", [user.workspaceId, ids])).rowCount
      : 0;
    // Campaigns (with their ad sets, ads and facts) imported from other ad accounts.
    const deletedCampaigns = (await client.query(
      `DELETE FROM campaigns c USING ad_accounts a
       WHERE a.id = c.ad_account_id AND c.workspace_id = $1 AND a.external_account_id <> ALL($2::text[])`,
      [user.workspaceId, LOOQME_ACCOUNT_IDS]
    )).rowCount;
    // Run history of the removed projects / accounts.
    const deletedRuns = (await client.query(
      `DELETE FROM sync_runs r WHERE r.workspace_id = $1 AND (r.project_id IS NULL OR r.ad_account_id IN (
         SELECT id FROM ad_accounts WHERE external_account_id <> ALL($2::text[])))`,
      [user.workspaceId, LOOQME_ACCOUNT_IDS]
    )).rowCount;
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      deletedProjects,
      projects: projects.rows.map((row) => row.name),
      deletedCampaigns,
      deletedRuns
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Non-LOOQME cleanup failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "cleanup_failed" }, { status: 500 });
  } finally {
    client.release();
    await pool.end();
  }
}
