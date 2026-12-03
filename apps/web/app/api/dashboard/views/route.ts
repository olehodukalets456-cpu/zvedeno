import { NextResponse, type NextRequest } from "next/server";
import { LOOQME_PROJECTS } from "@zvedeno/classification";
import { createDatabase } from "@zvedeno/database";
import { canEditReports, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";
import { cleanViewQuery, createReportView, deleteReportView } from "../../../../lib/report-views";

export const dynamic = "force-dynamic";

const SLUGS = new Set<string>(LOOQME_PROJECTS.map((project) => project.slug));
const BREAKDOWNS = new Set(["date", "month", "weekday", "project", "source", "campaign", "adGroup", "creative", "format"]);
const BASE_COLUMNS = ["spend", "impressions", "clicks", "ctr", "cpc", "cpm", "results", "cr", "cpa"];

/** Create (from the Дашборди form or from a report query) or delete a custom dashboard. */
export async function POST(request: NextRequest) {
  const user = await currentWorkspaceUser();
  if (!user || !canEditReports(user)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const form = await request.formData();
  const origin = process.env.APP_URL ?? request.nextUrl.origin;
  const list = new URL("/dashboards", origin);
  const { pool } = createDatabase();
  try {
    if (form.get("action") === "delete") {
      await deleteReportView(pool, user.workspaceId, String(form.get("id") ?? ""));
      return NextResponse.redirect(list, 303);
    }
    const name = String(form.get("name") ?? "").trim().slice(0, 60);
    let query = cleanViewQuery(String(form.get("query") ?? ""));
    if (!query) {
      const projects = form.getAll("projects").map(String).filter((slug) => SLUGS.has(slug));
      const breakdown = String(form.get("breakdown") ?? "date");
      const params = new URLSearchParams();
      params.set("projects", (projects.length ? projects : ["looqme-getbuzz"]).join(","));
      params.set("range", String(form.get("range") ?? "last30").slice(0, 20));
      params.set("group1", BREAKDOWNS.has(breakdown) ? breakdown : "date");
      for (const column of BASE_COLUMNS) params.append("cols", column);
      for (const id of form.getAll("events").map(String).filter((id) => /^[a-z_]{2,30}$/.test(id))) {
        params.append("cols", "ev:" + id);
        params.append("cols", "ce:" + id);
      }
      query = cleanViewQuery(params.toString());
    }
    if (!name) {
      list.searchParams.set("error", "name");
      return NextResponse.redirect(list, 303);
    }
    const id = await createReportView(pool, user.workspaceId, user.id, name, query);
    return NextResponse.redirect(new URL("/dashboards/" + id, origin), 303);
  } finally {
    await pool.end();
  }
}
