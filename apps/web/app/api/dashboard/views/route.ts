import { NextResponse, type NextRequest } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { canEditReports, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";
import { cleanViewQuery, createReportView, deleteReportView } from "../../../../lib/report-views";

export const dynamic = "force-dynamic";

/** Save the current report as a named dashboard, or delete one. */
export async function POST(request: NextRequest) {
  const user = await currentWorkspaceUser();
  if (!user || !canEditReports(user)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const form = await request.formData();
  const origin = process.env.APP_URL ?? request.nextUrl.origin;
  const query = cleanViewQuery(String(form.get("query") ?? ""));
  const { pool } = createDatabase();
  try {
    if (form.get("action") === "delete") {
      await deleteReportView(pool, user.workspaceId, String(form.get("id") ?? ""));
      return NextResponse.redirect(new URL("/dashboard?" + query, origin), 303);
    }
    const name = String(form.get("name") ?? "").trim().slice(0, 60);
    if (!name) return NextResponse.redirect(new URL("/dashboard?" + query, origin), 303);
    const id = await createReportView(pool, user.workspaceId, user.id, name, query);
    return NextResponse.redirect(new URL("/dashboard?" + query + (query ? "&" : "") + "v=" + id, origin), 303);
  } finally {
    await pool.end();
  }
}
