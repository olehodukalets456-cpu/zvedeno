import Link from "next/link";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { LOOQME_META_ACCOUNT_ID } from "@zvedeno/classification";
import { redirect } from "next/navigation";
import {
  adAccounts,
  createDatabase,
  dailyInsights,
  projectAdAccounts,
  projects,
  syncRuns, ensureGoogleAdsTables } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../lib/auth/workspace-user";
import { SignOutButton } from "../components/sign-out-button";

type ProjectsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export const dynamic = "force-dynamic";

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const query = await searchParams;
  const currentUser = await currentWorkspaceUser();
  if (!currentUser) redirect("/auth/sign-in?callbackUrl=/projects");
  // traffb.online is one LOOQME dashboard. Preserve Google OAuth/sync statuses
  // when returning from their redirects, but never show the old project grid.
  if ((process.env.APP_URL ?? "").includes("traffb.online")) {
    const params=new URLSearchParams();
    for(const [key,value] of Object.entries(query)){
      const v=Array.isArray(value)?value[0]:value;
      if(v!==undefined)params.set(key,v);
    }
    redirect("/dashboard"+(params.size?"?"+params.toString():""));
  }

  const { db, pool } = createDatabase();
  try {
    const projectRows = await db
      .select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        currency: projects.currency,
        timezone: projects.timezone,
        archived: projects.archived,
        updatedAt: projects.updatedAt
      })
      .from(projects)
      .where(eq(projects.workspaceId, currentUser.workspaceId))
      .orderBy(asc(projects.archived), desc(projects.updatedAt), asc(projects.name));

    const [looqmeAccount] = await db
      .select({ id: adAccounts.id })
      .from(adAccounts)
      .where(and(
        eq(adAccounts.workspaceId, currentUser.workspaceId),
        eq(adAccounts.externalAccountId, LOOQME_META_ACCOUNT_ID)
      ))
      .limit(1);

    await ensureGoogleAdsTables(pool).catch(() => undefined);
    const googleConnectionRows = await pool.query<{
      customer_id: string; email: string; status: string;
      last_sync_at: Date | null; last_error: string | null;
    }>(
      "SELECT customer_id,email,status,last_sync_at,last_error FROM google_ads_auth WHERE workspace_id=$1 AND customer_id=$2 LIMIT 1",
      [currentUser.workspaceId,"8116290737"]
    );
    const googleConnection = googleConnectionRows.rows[0];

    const accountCountRows = await db
      .select({ projectId: projectAdAccounts.projectId, total: count() })
      .from(projectAdAccounts)
      .innerJoin(projects, eq(projectAdAccounts.projectId, projects.id))
      .where(eq(projects.workspaceId, currentUser.workspaceId))
      .groupBy(projectAdAccounts.projectId);

    const insightCountRows = await db
      .select({ projectId: dailyInsights.projectId, total: count() })
      .from(dailyInsights)
      .innerJoin(projects, eq(dailyInsights.projectId, projects.id))
      .where(eq(projects.workspaceId, currentUser.workspaceId))
      .groupBy(dailyInsights.projectId);

    const recentRunRows = await db
      .select({ projectId: syncRuns.projectId, status: syncRuns.status, createdAt: syncRuns.createdAt })
      .from(syncRuns)
      .innerJoin(projects, eq(syncRuns.projectId, projects.id))
      .where(eq(projects.workspaceId, currentUser.workspaceId))
      .orderBy(desc(syncRuns.createdAt));

    const [inventory] = await db
      .select({ total: count() })
      .from(adAccounts)
      .where(eq(adAccounts.workspaceId, currentUser.workspaceId));

    const accountCounts = new Map(accountCountRows.map((row) => [row.projectId, Number(row.total)]));
    const insightCounts = new Map(insightCountRows.map((row) => [row.projectId, Number(row.total)]));
    const latestRuns = new Map<string, { status: string; createdAt: Date }>();
    for (const run of recentRunRows) {
      if (run.projectId && !latestRuns.has(run.projectId)) {
        latestRuns.set(run.projectId, { status: run.status, createdAt: run.createdAt });
      }
    }

    // traffb.online is LOOQME's private reporting application, not the
    // general Zvedeno admin project inventory. Never delete legacy data here.
    const looqmeOnly = (process.env.APP_URL ?? "").includes("traffb.online");
    const allowedDirections = new Set(["looqme-getbuzz","looqme-hub","looqme-reports","looqme-think"]);
    const visibleProjects = looqmeOnly
      ? projectRows.filter((project) => allowedDirections.has(project.slug))
      : projectRows;
    const directionOrder = ["looqme-getbuzz","looqme-hub","looqme-reports","looqme-think"];
    const activeProjects = visibleProjects.filter((project) => !project.archived)
      .sort((a,b) => directionOrder.indexOf(a.slug)-directionOrder.indexOf(b.slug));
    const archivedProjects = visibleProjects.filter((project) => project.archived);
    const canManage = canManageWorkspace(currentUser);
    const error = single(query.error);

    return (
      <div className="aiShell workspaceDashboardShell">
        <div className="aiAmbient" aria-hidden="true"><i /><i /><i /></div>
        <header className="workspaceDashboardTopbar">
          <Link className="aiBrand" href="/projects"><span className="aiBrandMark" />Zvedeno</Link>
          <nav className="workspaceDashboardNav" aria-label="Workspace">
            <Link className="isActive" href="/projects">Проєкти</Link>
            <Link href="/setup">Підключення</Link>
            <Link href="/users">Користувачі</Link>
          </nav>
          <div className="workspaceDashboardUser">
            <span><strong>{currentUser.name ?? currentUser.email}</strong><small>{currentUser.role}</small></span>
            <SignOutButton />
          </div>
        </header>

        <main className="workspaceDashboard">
          <header className="workspaceDashboardHero">
            <div>
              <div className="eyebrow">LOOQME · PERFORMANCE</div>
              <h1>{looqmeOnly ? "GetBuzz · Hub · Reports · THINK" : "Проєкти, джерела й звіти в одному кабінеті."}</h1>
              <p>
                Усі чотири напрями використовують один Meta-акаунт, але в кожному звіті бачиш лише свої кампанії, оголошення й креативи. Google Ads підключається окремо.
              </p>
            </div>
            {canManage && !looqmeOnly && (
              <Link className="primaryButton aiPrimary workspaceCreateProject" href={Number(inventory?.total ?? 0) > 0 ? "/setup/accounts" : "/setup"}>
                {Number(inventory?.total ?? 0) > 0 ? "+ Новий проєкт" : "Підключити Meta"}
              </Link>
            )}
          </header>

          {query.googleAds === "connected" && <div className="successNotice">Google Ads OAuth підключено. Тепер запусти імпорт рекламних кампаній та ключових слів.</div>}
          {query.googleAds === "synced" && <div className="successNotice">Google Ads імпортовано: кампаній {single(query.googleCampaignRows)}, оголошень {single(query.googleAdRows)}, ключів {single(query.googleKeywordRows)}, запитів {single(query.googleSearchTermRows)}.</div>}
          {query.error === "google_ads_access_pending" && <div className="errorNotice">Google Cloud ще не дозволив production API. Перевір Explorer access для проєкту zvedeno.</div>}
          {query.error === "google_ads_sync_failed" && <div className="errorNotice">Імпорт Google Ads завершився помилкою. Перевір права користувача на акаунт 811-629-0737 та стан доступу API.</div>}
          {query.welcome === "1" && <div className="successNotice">Кабінет активовано. Тепер можна підключати Meta й створювати проєкти.</div>}
          {query.saved === "1" && <div className="successNotice">Налаштування проєкту збережено.</div>}
          {query.looqme === "prepared" && <div className="successNotice">Чотири напрями LOOQME готові. Відкрий звіт і натисни «Оновити», щоб завантажити Meta з 01.11.2026.</div>}
          {error === "looqme_account_missing" && <div className="errorNotice">Спочатку підключи Meta-кабінет LOOQME (112735379517842), після цього створимо чотири напрями.</div>}
          {error === "forbidden" && <div className="errorNotice">Для цієї дії потрібна роль owner або admin.</div>}
          {error === "project_not_found" && <div className="errorNotice">Проєкт не знайдений у твоєму workspace або він архівований.</div>}
          {error && !["forbidden", "project_not_found", "looqme_account_missing","google_ads_access_pending","google_ads_sync_failed"].includes(error) && <div className="errorNotice">Не вдалося завершити дію: {error}</div>}

          {canManage && !looqmeOnly && (
            <section className="workspaceEmptyProject aiGlass">
              <div className="eyebrow">LOOQME MIGRATION</div>
              <h2>GetBuzz · LOOQME Hub · Reports · THINK</h2>
              <p>Чотири окремі проєкти в одному робочому просторі. Meta-кабінет спільний, але кампанії, креативи й витрати розділені. Google Ads підключимо як окреме джерело, без змішування результатів.</p>
              {looqmeAccount ? (
                <form method="post" action="/api/projects/looqme-import">
                  <button className="primaryButton aiPrimary" type="submit">Створити / перевірити 4 напрями LOOQME</button>
                </form>
              ) : (
                <Link className="secondaryButton aiSecondary" href="/api/integrations/meta/connect">Авторизувати Facebook для LOOQME</Link>
              )}
            </section>
          )}

          {looqmeOnly && <section className="workspaceEmptyProject aiGlass">
            <div className="eyebrow">GOOGLE ADS · 811-629-0737</div>
            <h2>Підключення Google Ads</h2>
            <p>{googleConnection
              ? `Авторизовано: ${googleConnection.email}. ${googleConnection.last_sync_at
                  ? "Останній імпорт: " + new Date(googleConnection.last_sync_at).toLocaleString("uk-UA")
                  : "Дані ще не завантажувалися."}`
              : "Google Ads API — окреме джерело. Потрібен OAuth-дозвіл Google Ads, не доступ до Google Sheets."}</p>
            {googleConnection?.last_error && <p className="configNotice">{googleConnection.last_error}</p>}
            {canManage && <div className="workspaceProjectActions">
              <Link className="secondaryButton aiSecondary" href="/api/integrations/google-ads/connect">
                {googleConnection ? "Повторно авторизувати Google Ads" : "Авторизувати Google Ads"}
              </Link>
              {googleConnection && <form method="post" action="/api/integrations/google-ads/sync">
                <button type="submit" className="primaryButton aiPrimary">Імпортувати Google Ads</button>
              </form>}
            </div>}
            {!googleConnection && <p style={{fontSize:12}}>
              Один раз додай до Google Cloud → APIs & Services → Credentials → Web OAuth Client
              у полі Authorized redirect URIs:
              <code style={{display:"block",userSelect:"all",overflowWrap:"anywhere",marginTop:7}}>https://traffb.online/api/integrations/google-ads/callback</code>
            </p>}
            <small>Google Cloud: zvedeno · Customer ID: 811-629-0737 · Для виробничих даних необхідний схвалений Explorer access.</small>
          </section>}

          <section className="workspaceSummaryGrid">
            <article><strong>{activeProjects.length}</strong><span>активних проєктів</span></article>
            <article><strong>{looqmeOnly ? Number(Boolean(looqmeAccount)) : Number(inventory?.total ?? 0)}</strong><span>підключених Meta-кабінетів LOOQME</span></article>
            <article><strong>{activeProjects.reduce((sum, project) => sum + (insightCounts.get(project.id) ?? 0), 0)}</strong><span>денних фактів у workspace</span></article>
          </section>

          {activeProjects.length === 0 ? (
            <section className="workspaceEmptyProject aiGlass">
              <div className="eyebrow">START HERE</div>
              <h2>{Number(inventory?.total ?? 0) > 0 ? "Створи перший проєкт" : "Спочатку підключи Meta"}</h2>
              <p>
                {Number(inventory?.total ?? 0) > 0
                  ? "Обери рекламні кабінети, дай проєкту назву та опиши, що має бути у звіті."
                  : "Після авторизації Facebook система збере доступні рекламні кабінети, а потім запропонує створити проєкт."}
              </p>
              {canManage && (
                <Link className="primaryButton aiPrimary" href={Number(inventory?.total ?? 0) > 0 ? "/setup/accounts" : "/setup"}>
                  Продовжити
                </Link>
              )}
            </section>
          ) : (
            <section className="workspaceProjectGrid">
              {activeProjects.map((project) => {
                const lastRun = latestRuns.get(project.id);
                return (
                  <article className="workspaceProjectCard aiGlass" key={project.id}>
                    <div className="workspaceProjectCardTop">
                      <span className="workspaceProjectStatus">ACTIVE</span>
                      <small>{lastRun ? `${lastRun.status} · ${lastRun.createdAt.toLocaleString("uk-UA")}` : "ще не синхронізовано"}</small>
                    </div>
                    <div>
                      <h2>{project.name}</h2>
                      <p>{project.currency ?? "—"} · {project.timezone}</p>
                    </div>
                    <div className="workspaceProjectStats">
                      <span><strong>{accountCounts.get(project.id) ?? 0}</strong> кабінетів</span>
                      <span><strong>{insightCounts.get(project.id) ?? 0}</strong> фактів</span>
                    </div>
                    <div className="workspaceProjectActions">
                      <Link className="primaryButton aiPrimary" href={`/projects/${project.id}/analytics`}>Відкрити звіт</Link>
                      <Link className="secondaryButton aiSecondary" href={`/projects/${project.id}`}>Керування</Link>
                      {canManage && <Link className="secondaryButton aiSecondary" href={`/setup/accounts?projectId=${project.id}`}>Додати кабінет</Link>}
                    </div>
                    {canManage && (
                      <details className="workspaceProjectSettings">
                        <summary>Налаштування проєкту</summary>
                        <form action={`/api/projects/${project.id}/settings`} method="post">
                          <input type="hidden" name="action" value="rename" />
                          <label className="fieldLabel">Назва<input name="name" defaultValue={project.name} required /></label>
                          <button className="secondaryButton aiSecondary" type="submit">Зберегти назву</button>
                        </form>
                        <form action={`/api/projects/${project.id}/settings`} method="post">
                          <input type="hidden" name="action" value="archive" />
                          <button className="workspaceDangerButton" type="submit">Архівувати проєкт</button>
                        </form>
                      </details>
                    )}
                  </article>
                );
              })}
            </section>
          )}

          {canManage && archivedProjects.length > 0 && (
            <details className="workspaceArchivedProjects">
              <summary>Архівовані проєкти ({archivedProjects.length})</summary>
              <div className="workspaceArchivedList">
                {archivedProjects.map((project) => (
                  <div key={project.id}>
                    <span><strong>{project.name}</strong><small>{project.currency ?? "—"} · {project.timezone}</small></span>
                    <form action={`/api/projects/${project.id}/settings`} method="post">
                      <input type="hidden" name="action" value="restore" />
                      <button className="secondaryButton aiSecondary" type="submit">Відновити</button>
                    </form>
                  </div>
                ))}
              </div>
            </details>
          )}
        </main>
      </div>
    );
  } finally {
    await pool.end();
  }
}
