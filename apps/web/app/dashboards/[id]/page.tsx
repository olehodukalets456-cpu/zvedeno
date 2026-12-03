import { notFound, redirect } from "next/navigation";
import { createDatabase } from "@zvedeno/database";
import { canEditReports, currentWorkspaceAccess } from "../../../lib/auth/workspace-user";
import { getReportView } from "../../../lib/report-views";
import { LooqmeAnalytics } from "../../projects/[projectId]/looqme-analytics";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** One saved dashboard; only the period can be changed here (range/from/to in the URL). */
export default async function DashboardPage({ params, searchParams }: Props) {
  const { id } = await params;
  const access = await currentWorkspaceAccess();
  if (access.status === "auth_unavailable") {
    return <main className="kt"><div className="ktNotice">Сервіс авторизації тимчасово не відповідає. Онови сторінку за кілька секунд.</div></main>;
  }
  if (access.status !== "allowed") redirect("/auth/sign-in?callbackUrl=" + encodeURIComponent("/dashboards/" + id));
  const { pool } = createDatabase();
  let view: Awaited<ReturnType<typeof getReportView>> = null;
  try {
    view = await getReportView(pool, access.user.workspaceId, id);
  } finally {
    await pool.end();
  }
  if (!view) notFound();

  // The saved configuration, with anything in the URL (period, sorting) on top.
  const saved = new URLSearchParams(view.query);
  const overrides = await searchParams;
  for (const [key, value] of Object.entries(overrides)) {
    if (key === "projects" || value === undefined) continue;
    saved.delete(key);
    for (const item of Array.isArray(value) ? value : [value]) saved.append(key, item);
  }
  if (saved.get("range") && saved.get("range") !== "custom") { saved.delete("from"); saved.delete("to"); }
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(saved.keys())) {
    const values = saved.getAll(key);
    query[key] = values.length > 1 ? values : values[0]!;
  }
  return <LooqmeAnalytics unified query={query}
    dashboard={{ id: view.id, name: view.name, query: view.query, canEdit: canEditReports(access.user) }} />;
}
