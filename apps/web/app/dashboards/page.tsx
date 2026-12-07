import Link from "next/link";
import { redirect } from "next/navigation";
import { CLIENT, LOOQME_PROJECTS } from "@zvedeno/classification";
import { createDatabase } from "@zvedeno/database";
import { DIM_LABELS, EVENTS, PRESETS, type Dim } from "@zvedeno/reporting/looqme-report";
import { canEditReports, canManageWorkspace, currentWorkspaceAccess } from "../../lib/auth/workspace-user";
import { listReportViews } from "../../lib/report-views";
import { SignOutButton } from "../components/sign-out-button";
import "../dashboard/report.css";

export const dynamic = "force-dynamic";

const BREAKDOWNS: Dim[] = ["date", "month", "weekday", "project", "source", "campaign", "creative", "format"];
const PROJECT_NAMES = new Map<string, string>(LOOQME_PROJECTS.map((p) => [p.slug, p.name]));
const PRESET_LABELS = new Map(PRESETS.map((p) => [p.id, p.label]));

function describe(query: string): string {
  const params = new URLSearchParams(query);
  const projects = (params.get("projects") ?? "").split(",").filter(Boolean).map((slug) => PROJECT_NAMES.get(slug) ?? slug);
  const group = params.get("group1") as Dim | null;
  const events = params.getAll("cols").filter((c) => c.startsWith("ev:")).map((c) => EVENTS.find((e) => e.id === c.slice(3))?.label ?? c.slice(3));
  return [
    projects.join(" + ") || "—",
    PRESET_LABELS.get(params.get("range") ?? "") ?? "свій період",
    group && DIM_LABELS[group] ? "по: " + DIM_LABELS[group] : "",
    events.length ? "+ " + events.join(", ") : ""
  ].filter(Boolean).join(" · ");
}

export default async function DashboardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await currentWorkspaceAccess();
  if (access.status === "auth_unavailable") {
    return <main className="kt"><div className="ktNotice">Сервіс авторизації тимчасово не відповідає. Онови сторінку за кілька секунд.</div></main>;
  }
  if (access.status !== "allowed") redirect("/auth/sign-in?callbackUrl=%2Fdashboards");
  const user = access.user;
  const query = await searchParams;
  const { pool } = createDatabase();
  let views: Awaited<ReturnType<typeof listReportViews>> = [];
  try {
    views = await listReportViews(pool, user.workspaceId);
  } finally {
    await pool.end();
  }
  const canEdit = canEditReports(user);
  const canManage = canManageWorkspace(user);

  return <main className="kt">
    <header className="ktTop">
      <Link className="ktBrand" href="/dashboard">Zvedeno</Link>
      <span className="ktTopTitle">{CLIENT.brand}</span>
      <nav className="ktTopNav ktTopNavMain">
        <Link href="/dashboard">Звіт</Link>
        <Link className="isActive" href="/dashboards">Дашборди</Link>
      </nav>
      <nav className="ktTopNav">
        <Link href="/setup">Підключення</Link>
        {canManage && <Link href="/users">Користувачі</Link>}
        {canManage && <Link href="/dashboard/shares">Поділитись</Link>}
      </nav>
      <span className="ktUser">{user.name || user.email}<small>{user.role}</small></span>
      <SignOutButton className="ktLinkButton" />
    </header>

    <section className="ktPanel">
      <h2>Дашборди</h2>
      <p className="ktHint">Окремі зведення: картки по напрямах з порівнянням до попереднього періоду, графіки й таблиця за обраною розбивкою. Звіт при цьому не змінюється.</p>
      {single(query.error) === "name" && <div className="ktNotice ktWarn">Вкажи назву дашборду.</div>}
      <div className="dbGrid">
        {views.map((view) => <article key={view.id} className="dbCard">
          <Link href={"/dashboards/" + view.id} className="dbCardMain">
            <strong>{view.name}</strong>
            <span>{describe(view.query)}</span>
          </Link>
          {canEdit && <form action="/api/dashboard/views" method="post">
            <input type="hidden" name="action" value="delete" />
            <input type="hidden" name="id" value={view.id} />
            <button type="submit" className="dbDelete" title={"Видалити «" + view.name + "»"}>Видалити</button>
          </form>}
        </article>)}
        {!views.length && <div className="dbEmpty">Ще немає жодного дашборду.</div>}
      </div>
    </section>

    {canEdit && <section className="ktPanel">
      <h2>Новий дашборд</h2>
      <form action="/api/dashboard/views" method="post" className="ktShareForm dbForm">
        <label>Назва<input name="name" placeholder="Напр. GetBuzz · по днях" maxLength={60} required /></label>
        <fieldset>
          <legend>Напрями</legend>
          {LOOQME_PROJECTS.map((p) => <label key={p.slug} className="ktCheck"><input type="checkbox" name="projects" value={p.slug} defaultChecked />{p.name}</label>)}
        </fieldset>
        <label>Період за замовчуванням
          <select name="range" defaultValue="last30">{PRESETS.filter((p) => p.id !== "custom").map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        </label>
        <label>Розбивка
          <select name="breakdown" defaultValue="date">{BREAKDOWNS.map((d) => <option key={d} value={d}>{DIM_LABELS[d]}</option>)}</select>
        </label>
        <fieldset className="dbEvents">
          <legend>Додаткові конверсії (кількість і ціна)</legend>
          {EVENTS.map((e) => <label key={e.id} className="ktCheck"><input type="checkbox" name="events" value={e.id} />{e.label}</label>)}
        </fieldset>
        <button type="submit" className="ktBtn ktBtnAccent">Створити дашборд</button>
      </form>
    </section>}
  </main>;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}
