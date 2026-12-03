import { NextRequest, NextResponse } from "next/server";
import { runScheduledSyncCycle } from "@zvedeno/sync-engine";
import { createDatabase, ensureGoogleAdsTables } from "@zvedeno/database";
import { refreshMetaAdAccounts } from "../../../../lib/meta-account-refresh";
import { syncGoogleAdsWorkspace } from "../../../../lib/google-ads-sync";

/** Google Ads used to be refreshed only by the manual button. */
async function syncGoogleAdsEverywhere(): Promise<{ workspaces: number; errors: number }> {
  const { pool } = createDatabase();
  let workspaces: string[] = [];
  try {
    await ensureGoogleAdsTables(pool);
    const rows = await pool.query<{ workspace_id: string }>(
      "SELECT DISTINCT workspace_id FROM google_ads_auth WHERE status IN ('active','error')"
    );
    workspaces = rows.rows.map((row) => row.workspace_id);
  } catch (error) {
    console.error("Google Ads workspace lookup failed", error instanceof Error ? error.message : "unknown");
    return { workspaces: 0, errors: 1 };
  } finally {
    await pool.end();
  }
  let errors = 0;
  for (const workspaceId of workspaces) {
    try { await syncGoogleAdsWorkspace(workspaceId); }
    catch (error) { errors += 1; console.error("Scheduled Google Ads sync failed", error instanceof Error ? error.message : "unknown"); }
  }
  return { workspaces: workspaces.length, errors };
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

async function run(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  try {
    const accountRefresh = await refreshMetaAdAccounts();
    const summary = await runScheduledSyncCycle();
    const googleAds = await syncGoogleAdsEverywhere();
    const errors = summary.errors + accountRefresh.errors + googleAds.errors;

    return NextResponse.json({
      ok: errors === 0,
      ranAt: new Date().toISOString(),
      accountRefresh,
      googleAds,
      ...summary,
      errors
    }, { status: errors === 0 ? 200 : 207 });
  } catch (error) {
    console.error("Hourly sync failed", error);
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "hourly_sync_failed"
    }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return run(request);
}

export async function POST(request: NextRequest) {
  return run(request);
}
