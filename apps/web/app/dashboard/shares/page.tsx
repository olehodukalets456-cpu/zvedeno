import Link from "next/link";
import { redirect } from "next/navigation";
import { LOOQME_PROJECTS } from "@zvedeno/classification";
import { createDatabase } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { listShares } from "../../../lib/dashboard-shares";
import { CopyLinkButton } from "../report-client";
import "../report.css";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const NAMES = new Map<string, string>(LOOQME_PROJECTS.map((project) => [project.slug, project.name]));
const fmt = (value: string | null) => value
  ? new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value))
  : "—";

export default async function DashboardSharesPage({ searchParams }: Props) {
  const user = await currentWorkspaceUser();
  if (!user) redirect("/auth/sign-in?callbackUrl=%2Fdashboard%2Fshares");
  if (!canManageWorkspace(user)) redirect("/dashboard?error=forbidden");
  const query = await searchParams;
  const preselected = String(query.projects ?? "").split(",").filter((slug) => NAMES.has(slug));
  const origin = process.env.APP_URL ?? "https://traffb.online";
  const { pool } = createDatabase();
  let shares;
  try { shares = await listShares(pool, user.workspaceId, origin); } finally { await pool.end(); }
  const active = shares.filter((share) => !share.revokedAt && (!share.expiresAt || new Date(share.expiresAt) > new Date()));
  const inactive = shares.filter((share) => !active.includes(share));

  return <main className="kt">
    <header className="ktTop">
      <Link className="ktBrand" href="/dashboard">Zvedeno</Link>
      <span className="ktTopTitle">Доступ за посиланням</span>
      <nav className="ktTopNav"><Link href="/dashboard">← До звіту</Link></nav>
    </header>

    <section className="ktPanel">
      <h2>Нове посилання</h2>
      <p className="ktHint">Будь-хто з посиланням бачить звіт без входу і може змінювати період, групування, колонки й фільтри.
        Кнопок оновлення, налаштувань і даних інших напрямів у нього немає. Посилання можна вимкнути будь-коли.</p>
      <form action="/api/dashboard/shares" method="post" className="ktShareForm">
        <label>Назва<input name="label" placeholder="Напр.: GetBuzz для команди продукту" maxLength={120} /></label>
        <fieldset>
          <legend>Напрями, які буде видно</legend>
          {LOOQME_PROJECTS.map((project) => <label key={project.slug} className="ktCheck">
            <input type="checkbox" name="projects" value={project.slug} defaultChecked={preselected.length ? preselected.includes(project.slug) : true} />
            {project.name}
          </label>)}
        </fieldset>
        <label>Діє
          <select name="expires" defaultValue="">
            <option value="">Без обмеження</option>
            <option value="7">7 днів</option>
            <option value="30">30 днів</option>
            <option value="90">90 днів</option>
          </select>
        </label>
        <button className="ktBtn ktBtnAccent" type="submit">Створити посилання</button>
      </form>
      {query.created && <div className="ktNotice">Посилання створено — скопіюй його нижче.</div>}
      {query.revoked && <div className="ktNotice">Посилання вимкнено. Хто відкриє його, побачить «сторінку не знайдено».</div>}
      {query.error && <div className="ktNotice ktWarn">Обери хоча б один напрям.</div>}
    </section>

    <section className="ktPanel">
      <h2>Активні посилання</h2>
      {!active.length && <p className="ktHint">Поки немає.</p>}
      {active.length > 0 && <div className="ktTableWrap ktTableStatic"><table className="ktTable">
        <thead><tr><th>Назва</th><th>Напрями</th><th>Посилання</th><th className="ktNum">Відкриттів</th><th>Остання активність</th><th>Діє до</th><th /></tr></thead>
        <tbody>{active.map((share) => <tr key={share.id}>
          <td>{share.label}</td>
          <td>{share.projectSlugs.map((slug) => NAMES.get(slug) ?? slug).join(", ")}</td>
          <td className="ktLinkCell">{share.url && <><input readOnly value={share.url} aria-label="Посилання" /> <CopyLinkButton url={share.url} /></>}</td>
          <td className="ktNum">{share.viewCount}</td>
          <td>{fmt(share.lastViewedAt)}</td>
          <td>{share.expiresAt ? fmt(share.expiresAt) : "без обмеження"}</td>
          <td><form action="/api/dashboard/shares" method="post">
            <input type="hidden" name="action" value="revoke" /><input type="hidden" name="id" value={share.id} />
            <button className="ktBtn ktBtnDanger" type="submit">Вимкнути</button>
          </form></td>
        </tr>)}</tbody>
      </table></div>}
      {inactive.length > 0 && <p className="ktHint">Вимкнені або прострочені: {inactive.length}.</p>}
    </section>
  </main>;
}
