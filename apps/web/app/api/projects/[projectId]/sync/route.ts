import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { createDatabase, projects } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../../lib/auth/workspace-user";
import {
  refreshCreativeWeeklySnapshots,
  syncGoogleReports,
  syncManualWeeklyReports,
  syncMetaData
} from "@zvedeno/sync-engine";

function projectUrl(projectId: string): URL {
  return new URL(`/projects/${projectId}`, (process.env.APP_URL ?? "http://localhost:3000"));
}

export async function POST(_request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const actor = await currentWorkspaceUser();
  if (!actor || !canManageWorkspace(actor)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { projectId } = await context.params;
  const { db, pool } = createDatabase();
  let project: { slug: string } | undefined;
  try {
    [project] = await db
      .select({ slug: projects.slug })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, actor.workspaceId), eq(projects.archived, false)))
      .limit(1);
  } finally {
    await pool.end();
  }

  if (!project) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  const isLooqme = project.slug.startsWith("looqme-");

  try {
    const meta = await syncMetaData({ projectId });
    // LOOQME serves live in-app analytics: no unrelated Google Sheets work on refresh.
    const weekly = isLooqme ? { snapshots: 0 } : await refreshCreativeWeeklySnapshots({ projectId });
    const sheets = isLooqme ? { appended: 0, updated: 0, errors: 0 } : await syncGoogleReports({ projectId });
    const manualWeekly = isLooqme ? { appended: 0, updated: 0, errors: 0 } : await syncManualWeeklyReports({ projectId });
    const url = projectUrl(projectId);
    url.searchParams.set("sync", meta.errors === 0 ? "done" : "partial");
    url.searchParams.set("meta", String(meta.insights));
    url.searchParams.set("weekly", String(weekly.snapshots));
    url.searchParams.set("sheets", String(sheets.appended + sheets.updated + manualWeekly.appended + manualWeekly.updated));
    url.searchParams.set("errors", String(meta.errors + sheets.errors + manualWeekly.errors));
    return NextResponse.redirect(url, 303);
  } catch (error) {
    console.error("Project sync failed", { projectId, error });
    const url = projectUrl(projectId);
    url.searchParams.set("error", "sync_failed");
    return NextResponse.redirect(url, 303);
  }
}

// Never launch a paid/ad API data mutation via a URL prefetch or crawler.
export async function GET() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
}
