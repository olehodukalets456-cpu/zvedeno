import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { createDatabase, projects, publicReportShares } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../../lib/auth/workspace-user";

type RouteContext = { params: Promise<{ projectId: string }> };

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function POST(request: NextRequest, context: RouteContext) {
  const currentUser = await currentWorkspaceUser();
  if (!currentUser || !canManageWorkspace(currentUser)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { projectId } = await context.params;
  const body = await request.json().catch(() => ({})) as { action?: string };
  const action = body.action === "revoke" ? "revoke" : "create";
  const { db, pool } = createDatabase();

  try {
    const [project] = await db
      .select({ id: projects.id, workspaceId: projects.workspaceId })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, currentUser.workspaceId)))
      .limit(1);

    if (!project) return NextResponse.json({ error: "project_not_found" }, { status: 404 });

    const now = new Date();
    await db
      .update(publicReportShares)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(publicReportShares.projectId, project.id), isNull(publicReportShares.revokedAt)));

    if (action === "revoke") {
      return NextResponse.json({ ok: true });
    }

    const token = randomBytes(32).toString("base64url");
    await db.insert(publicReportShares).values({
      workspaceId: project.workspaceId,
      projectId: project.id,
      tokenHash: hashToken(token)
    });

    const origin = request.nextUrl.origin;
    return NextResponse.json({
      ok: true,
      url: `${origin}/r/${token}`
    });
  } catch (error) {
    console.error("Public report share failed", error);
    return NextResponse.json({ error: "share_failed" }, { status: 500 });
  } finally {
    await pool.end();
  }
}
