import { and, eq, isNull, max } from "drizzle-orm";
import {
  adAccounts,
  createDatabase,
  projectAdAccounts,
  projects,
  reportRecipes,
  syncRuns
} from "@zvedeno/database";
import { syncGoogleReports } from "./direction-reports-sync";
import { syncMetaData } from "./meta-sync";

type RecipeConfig = { refreshMinutes?: number };

export type ScheduledSyncSummary = {
  dueProjects: number;
  metaInsights: number;
  sheetRows: number;
  errors: number;
};

/**
 * The same Meta ad account may serve several independent reporting projects.
 * Account-level lastSuccessfulSyncAt is NOT a reliable freshness marker for
 * those projects. Use each project's last successful Meta sync run instead.
 */
export async function runScheduledSyncCycle(now = new Date()): Promise<ScheduledSyncSummary> {
  const { db, pool } = createDatabase();
  let rows: Array<{ projectId: string; config: Record<string, unknown> }> = [];
  let lastRuns: Array<{ projectId: string | null; lastSync: Date | string | null }> = [];

  try {
    rows = await db
      .select({
        projectId: projects.id,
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

  const grouped = new Map<string, number>();
  for (const row of rows) {
    const config = row.config as RecipeConfig;
    const configured = Number(config.refreshMinutes ?? 60);
    const refreshMinutes = Number.isFinite(configured) ? Math.max(15, configured) : 60;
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

  const summary: ScheduledSyncSummary = {
    dueProjects: dueProjectIds.length,
    metaInsights: 0,
    sheetRows: 0,
    errors: 0
  };

  for (const projectId of dueProjectIds) {
    const meta = await syncMetaData({ projectId });
    const sheets = await syncGoogleReports({ projectId });
    summary.metaInsights += meta.insights;
    summary.sheetRows += sheets.appended + sheets.updated;
    summary.errors += meta.errors + sheets.errors;
  }

  return summary;
}
