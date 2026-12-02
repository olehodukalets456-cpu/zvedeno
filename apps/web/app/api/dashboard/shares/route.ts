import { NextResponse, type NextRequest } from "next/server";
import { LOOQME_PROJECTS } from "@zvedeno/classification";
import { createDatabase } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";
import { createShare, revokeShare } from "../../../../lib/dashboard-shares";

export const dynamic = "force-dynamic";

const SLUGS = new Set<string>(LOOQME_PROJECTS.map((project) => project.slug));

/** Create or revoke a view-only dashboard link (owner/admin only). */
export async function POST(request: NextRequest) {
  const user = await currentWorkspaceUser();
  const back = new URL("/dashboard/shares", process.env.APP_URL ?? request.nextUrl.origin);
  if (!user || !canManageWorkspace(user)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const form = await request.formData();
  const { pool } = createDatabase();
  try {
    if (form.get("action") === "revoke") {
      await revokeShare(pool, user.workspaceId, String(form.get("id") ?? ""));
      back.searchParams.set("revoked", "1");
      return NextResponse.redirect(back, 303);
    }
    const projectSlugs = form.getAll("projects").map(String).filter((slug) => SLUGS.has(slug));
    if (!projectSlugs.length) {
      back.searchParams.set("error", "no_projects");
      return NextResponse.redirect(back, 303);
    }
    const days = Number(form.get("expires"));
    const label = String(form.get("label") ?? "").trim().slice(0, 120) || "LOOQME · звіт";
    await createShare(pool, {
      workspaceId: user.workspaceId, userId: user.id, label, projectSlugs,
      expiresInDays: Number.isInteger(days) && days > 0 && days <= 365 ? days : null
    });
    back.searchParams.set("created", "1");
    return NextResponse.redirect(back, 303);
  } finally {
    await pool.end();
  }
}
