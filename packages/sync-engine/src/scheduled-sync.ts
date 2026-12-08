import { and, eq, isNull, max } from "drizzle-orm";
import {
  adAccounts,
  createDatabase,
  projectAdAccounts,
  projects,
  reportRecipes,
  syncRuns
} from "@zvedeno/database";
import { LOOQME_META_ACCOUNT_ID, LOOQME_PROJECTS } from "@zvedeno/classification";
import { syncGoogleReports } from "./direction-reports-sync";
import { syncMetaData } from "./meta-sync";

type RecipeConfig = { refreshMinutes?: number };

export type ScheduledSyncSummary = {
  dueProjects: number;
  metaInsights: number;
  sheetRows: number;
  errors: number;
  /** Due projects not reached before the deadline; call again to continue. */
  remaining: number;
};

export type ScheduledSyncOptions = {
  now?: Date;
  /** Epoch ms after which no new project sync is started. */
  deadline?: number | undefined;
  lookbackDays?: number | undefined;
};

/**
 * The same Meta ad account may serve several independent reporting projects.
 * Account-level lastSuccessfulSyncAt is NOT a reliable freshness marker for
 * those projects. Use each project's last successful Meta sync run instead.
 */
export async function runScheduledSyncCycle(options: ScheduledSyncOptions = {}): Promise<ScheduledSyncSummary> {
  const now = options.now ?? new Date();
  const { db, pool } = createDatabase();
  let rows: Array<{ projectId: string; slug: string; externalAccountId: string; config: Record<string, unknown> }> = [];
  let lastRuns: Array<{ projectId: string | null; lastSync: Date | string | null }> = [];
  let lastFailures: Array<{ projectId: string | null; lastSync: Date | string | null }> = [];

  try {
    rows = await db
      .select({
        projectId: projects.id,
        slug: projects.slug,
        externalAccountId: adAccounts.externalAccountId,
        config: reportRecipes.config
      })
      .from(reportRecipes)
      .innerJoin(projects, eq(reportRecipes.projectId, projects.id))
      .innerJoin(projectAdAccounts, and(
        eq(projectAdAccounts.projectId, projects.id),
        isNull(projectAdAccounts.activeTo)
      ))
      .innerJoin(adAccounts, eq(projectAdAccounts.adAccountId, adAccounts.id))
      .where(and(eq(reportRecipes.enabled, true), eq(projects.archived, false)));

    lastRuns = await db
      .select({
        projectId: syncRuns.projectId,
        lastSync: max(syncRuns.finishedAt)
      })
      .from(syncRuns)
      .where(and(eq(syncRuns.jobType, "meta_sync"), eq(syncRuns.status, "succeeded")))
      .groupBy(syncRuns.projectId);

    lastFailures = await db
      .select({
        projectId: syncRuns.projectId,
        lastSync: max(syncRuns.finishedAt)
      })
      .from(syncRuns)
      .where(and(eq(syncRuns.jobType, "meta_sync"), eq(syncRuns.status, "failed")))
      .groupBy(syncRuns.projectId);
  } finally {
    await pool.end();
  }

  const lastSyncByProject = new Map<string, Date>();
  for (const row of lastRuns) {
    if (!row.projectId || !row.lastSync) continue;
    const completed = row.lastSync instanceof Date ? row.lastSync : new Date(row.lastSync);
    if (Number.isFinite(completed.getTime())) {
      lastSyncByProject.set(row.projectId, completed);
    }
  }

  // Legacy combined LOOQME projects on the shared account mix all directions;
  // they are not shown anywhere and only burn Meta API quota on every cycle.
  const looqmeSlugs = new Set<string>(LOOQME_PROJECTS.map((project) => project.slug));
  const looqmeAccount = LOOQME_META_ACCOUNT_ID.replace(/^act_/, "");
  // Zvedeno is LOOQME-only: nothing else is synced on schedule.
  rows = rows.filter((row) => row.externalAccountId.replace(/^act_/, "") === looqmeAccount && looqmeSlugs.has(row.slug));

  // Recipes stored refreshMinutes=1440, which silently turned an hourly
  // trigger into a daily refresh. Cap it so the schedule decides freshness.
  const maxRefresh = Math.max(15, Number(process.env.SYNC_MAX_REFRESH_MINUTES ?? 50));
  const grouped = new Map<string, number>();
  for (const row of rows) {
    const config = row.config as RecipeConfig;
    const configured = Number(config.refreshMinutes ?? 60);
    const refreshMinutes = Math.min(maxRefresh, Number.isFinite(configured) ? Math.max(15, configured) : 60);
    const previous = grouped.get(row.projectId);
    if (previous === undefined || refreshMinutes < previous) grouped.set(row.projectId, refreshMinutes);
  }

  const dueProjectIds = Array.from(grouped.entries())
    .filter(([projectId, minutes]) => {
      const lastSync = lastSyncByProject.get(projectId);
      if (!lastSync) return true;
      return lastSync.getTime() <= now.getTime() - minutes * 60 * 1000;
    })
    .map(([projectId]) => projectId);

  // A project whose latest run failed (e.g. an account Meta keeps answering
  // "reduce the amount of data") must not eat the whole time budget every hour
  // ahead of healthy projects: those go last.
  const lastFailureByProject = new Map<string, number>();
  for (const row of lastFailures) {
    if (!row.projectId || !row.lastSync) continue;
    const at = (row.lastSync instanceof Date ? row.lastSync : new Date(row.lastSync)).getTime();
    if (Number.isFinite(at)) lastFailureByProject.set(row.projectId, at);
  }
  const failing = (projectId: string) =>
    (lastFailureByProject.get(projectId) ?? 0) > (lastSyncByProject.get(projectId)?.getTime() ?? 0);
  // Oldest data first, so a run cut short by the time budget is finished by the next one.
  const lastOk = (projectId: string) => lastSyncByProject.get(projectId)?.getTime() ?? 0;
  dueProjectIds.sort((a, b) => Number(failing(a)) - Number(failing(b)) || lastOk(a) - lastOk(b));

  const summary: ScheduledSyncSummary = {
    dueProjects: dueProjectIds.length,
    metaInsights: 0,
    sheetRows: 0,
    errors: 0,
    remaining: 0
  };

  if (dueProjectIds.length) {
    // One call: projects that share an ad account reuse a single set of Meta API responses.
    const meta = await syncMetaData({
      projectIds: dueProjectIds,
      lookbackDays: options.lookbackDays,
      deadline: options.deadline
    });
    summary.metaInsights += meta.insights;
    summary.errors += meta.errors;
    summary.remaining = meta.skipped ?? 0;
  }
  for (const projectId of dueProjectIds) {
    if (options.deadline && Date.now() > options.deadline) break;
    const sheets = await syncGoogleReports({ projectId });
    summary.sheetRows += sheets.appended + sheets.updated;
    summary.errors += sheets.errors;
  }

  return summary;
}
