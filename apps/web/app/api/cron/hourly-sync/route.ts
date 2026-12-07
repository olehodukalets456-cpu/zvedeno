import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runScheduledSyncCycle, syncMetaData } from "@zvedeno/sync-engine";
import { CLIENT, LOOQME_PROJECTS } from "@zvedeno/classification";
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
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Stage = "meta" | "google" | "all";

/** Kyiv hour, so the once-a-day deep refresh lands at night local time. */
function kyivHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hour12: false }).format(new Date()));
}

async function run(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  // One function call has 300 s. Meta for every direction over 28 days plus
  // Google did not fit, so the caller runs stages separately and repeats the
  // Meta stage while "remaining" > 0. No new project starts after ~200 s.
  const params = request.nextUrl.searchParams;
  const stageParam = params.get("stage");
  const stage: Stage = stageParam === "meta" || stageParam === "google" ? stageParam : "all";
  const deadline = Date.now() + 200_000;
  // Recent days are what change hourly (7-day click attribution); once a day
  // (04:00 Kyiv) the full configured window is refreshed.
  const requested = Number(params.get("lookback"));
  const lookbackDays = Number.isFinite(requested) && requested >= 1
    ? Math.min(90, Math.floor(requested))
    : kyivHour() === 4 ? undefined : 7;

  // History backfill for a new client, one window per call (e.g. a month):
  // ?stage=backfill&from=2026-01-01&to=2026-01-31
  if (stageParam === "backfill") {
    const from = params.get("from") ?? "", to = params.get("to") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || from < CLIENT.historyStart) {
      return NextResponse.json({ ok: false, error: "bad_window" }, { status: 400 });
    }
    const { pool } = createDatabase();
    try {
      const projects = await pool.query<{ id: string }>(
        "SELECT id FROM projects WHERE slug = ANY($1::text[]) AND archived = false", [LOOQME_PROJECTS.map((d) => d.slug)]);
      const summary = await syncMetaData({ projectIds: projects.rows.map((p) => p.id), dateFrom: from, dateTo: to, fullBackfill: true, deadline });
      return NextResponse.json({ ok: summary.errors === 0, stage: "backfill", from, to, ...summary }, { status: summary.errors === 0 ? 200 : 207 });
    } catch (error) {
      console.error("Backfill failed", error instanceof Error ? error.message : "unknown");
      return NextResponse.json({ ok: false, error: "backfill_failed" }, { status: 500 });
    } finally {
      await pool.end();
    }
  }

  try {
    let errors = 0;
    const body: Record<string, unknown> = { stage, lookbackDays: lookbackDays ?? "default" };

    if (stage !== "google") {
      const accountRefresh = await refreshMetaAdAccounts();
      const summary = await runScheduledSyncCycle({ deadline, lookbackDays });
      errors += summary.errors + accountRefresh.errors;
      Object.assign(body, { accountRefresh, ...summary });
    }
    if (stage !== "meta" && CLIENT.google) {
      const googleAds = await syncGoogleAdsEverywhere();
      errors += googleAds.errors;
      body.googleAds = googleAds;
    }

    return NextResponse.json({
      ok: errors === 0,
      ranAt: new Date().toISOString(),
      ...body,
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
