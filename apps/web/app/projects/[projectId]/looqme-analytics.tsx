import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { createDatabase, ensureCreativeImagesTable } from "@zvedeno/database";
import {
  DEFAULT_METRICS, DIM_LABELS, METRICS, PRESETS, VIDEO_METRICS,
  formatMetric, kyivDate, metaResultRule, metaResultValue, optionalNumber, pivot,
  resolvePeriod, resultBreakdown, sortedChildren, videoFormat,
  type Dim, type Fact, type MetricKey, type Node, type PromotedObject
} from "@zvedeno/reporting/looqme-report";
import { canManageWorkspace, currentWorkspaceAccess, type CurrentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { loadUahRates } from "../../../lib/fx";
import { SignOutButton } from "../../components/sign-out-button";
import { DirectionSwitcher } from "../../dashboard/direction-switcher";
import { AutoSubmitForm, TreeController } from "../../dashboard/report-client";
import "../../dashboard/report.css";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
/** View-only link mode: no login, fixed workspace and directions, no admin actions. */
export type ShareContext = { token: string; workspaceId: string; label: string; projectSlugs: string[] };
type Props = { projectId?: string; unified?: boolean; query: Query; share?: ShareContext };

const ORDER = ["looqme-getbuzz", "looqme-hub", "looqme-reports", "looqme-think"] as const;
const SLUGS = new Set<string>(ORDER);
const GOOGLE_ONLY: Dim[] = ["keyword", "searchTerm"];

const REPORTS: Array<{ id: string; label: string; dims: Dim[]; google?: boolean; video?: boolean }> = [
  { id: "campaigns", label: "Кампанії", dims: ["campaign"] },
  { id: "adgroups", label: "Групи", dims: ["adGroup"] },
  { id: "creatives", label: "Креативи", dims: ["creative"] },
  { id: "days", label: "Дні", dims: ["date"] },
  { id: "months", label: "Місяці", dims: ["month"] },
  { id: "directions", label: "Напрями", dims: ["project"] },
  { id: "sources", label: "Джерела", dims: ["source"] },
  { id: "keywords", label: "Ключі", dims: ["keyword"], google: true },
  { id: "search_terms", label: "Пошукові запити", dims: ["searchTerm"], google: true },
  { id: "video", label: "Відео", dims: ["creative"], video: true }
];
const LEGACY_REPORT: Record<string, string> = {
  overview: "campaigns", campaign: "campaigns", adgroup: "adgroups", creative: "creatives", day: "days", month: "months"
};

function all(value: string | string[] | undefined): string[] {
  return Array.isArray(value) ? value : value ? [value] : [];
}
function single(value: string | string[] | undefined): string {
  return all(value)[0] ?? "";
}
function kyivTime(value: Date | string | null | undefined): string {
  if (!value) return "ще не було";
  return new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    .format(new Date(value));
}

function hrefWith(base: string, query: Query, patch: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) for (const item of all(value)) q.append(key, item);
  for (const [key, value] of Object.entries(patch)) {
    q.delete(key);
    if (value !== null) q.set(key, value);
  }
  return base + "?" + q.toString();
}

function Rows({ node, metrics, sort, order, explicitSort }:
  { node: Node; metrics: MetricKey[]; sort: MetricKey | "name"; order: "asc" | "desc"; explicitSort: boolean }): ReactNode {
  const out: ReactNode[] = [];
  const walk = (current: Node, parentId: string) => {
    for (const child of sortedChildren(current, sort, order, explicitSort)) {
      const hasChildren = child.children.size > 0;
      const sourceBadge = child.sources.size === 1 && (child.dim === "campaign" || child.dim === "creative" || child.dim === "adGroup")
        ? (child.sources.has("meta") ? "M" : "G") : null;
      out.push(
        <tr key={child.id} data-id={child.id} data-parent={parentId} data-depth={child.depth}
          hidden={child.depth > 1} className={"ktDepth" + Math.min(child.depth, 3)}>
          <td className="ktName" style={{ paddingLeft: 10 + (child.depth - 1) * 18 }}>
            <span className={"ktCaret" + (hasChildren ? "" : " isLeaf")} {...(hasChildren ? { "data-toggle": child.id } : {})}>▸</span>
            {child.dim === "creative" && (child.image
              ? <span className="ktThumb"><img src={child.image} alt="" loading="lazy" referrerPolicy="no-referrer" /></span>
              : <span className="ktThumb ktThumbEmpty" />)}
            {sourceBadge && <span className={"ktSrc ktSrc" + sourceBadge}>{sourceBadge}</span>}
            <span className="ktLabel" title={child.label + " · " + child.count + " рядків"}>{child.label}</span>
          </td>
          {metrics.map((key) => {
            const mixed = (key === "results" || key === "cpa" || key === "cr") && child.resultTypes.size > 1;
            const title = key === "results" || mixed ? resultBreakdown(child)
              : key === "spend" && child.spendOriginal.size ? Array.from(child.spendOriginal).map(([c, v]) => v.toFixed(2) + " " + c).join(" + ")
              : undefined;
            return <td key={key} className={"ktNum" + (mixed ? " ktMixed" : "")} title={title}>{formatMetric(child, key)}</td>;
          })}
        </tr>
      );
      if (hasChildren) walk(child, child.id);
    }
  };
  walk(node, "t");
  return out;
}

export async function LooqmeAnalytics({ projectId, unified = false, query, share }: Props) {
  let user: CurrentWorkspaceUser | null = null;
  let workspaceId: string;
  if (share) {
    workspaceId = share.workspaceId;
    unified = true;
  } else {
    const access = await currentWorkspaceAccess();
    if (access.status === "auth_unavailable") {
      return <main className="kt"><div className="ktNotice">Сервіс авторизації тимчасово не відповідає. Онови сторінку за кілька секунд — вихід з акаунту не потрібен.</div></main>;
    }
    if (access.status !== "allowed") redirect("/auth/sign-in?callbackUrl=%2Fdashboard");
    user = access.user;
    workspaceId = user.workspaceId;
  }

  const { pool } = createDatabase();
  try {
    const projectResult = await pool.query<{ id: string; name: string; slug: string }>(
      unified
        ? "SELECT id,name,slug FROM projects WHERE workspace_id=$1 AND slug=ANY($2::text[]) AND archived=false"
        : "SELECT id,name,slug FROM projects WHERE id=$1 AND workspace_id=$2 AND archived=false",
      unified ? [workspaceId, ORDER] : [projectId, workspaceId]
    );
    const available = projectResult.rows.filter((p) => SLUGS.has(p.slug) && (!share || share.projectSlugs.includes(p.slug)))
      .sort((a, b) => ORDER.indexOf(a.slug as typeof ORDER[number]) - ORDER.indexOf(b.slug as typeof ORDER[number]));
    if (!available.length) notFound();
    const requested = single(query.projects).split(",").filter(Boolean);
    const requestedAvailable = available.filter((p) => requested.includes(p.slug));
    // Unknown or not-shared directions in the URL fall back to the first allowed one.
    const selected = unified ? (requestedAvailable.length ? requestedAvailable : available.slice(0, 1)) : available;
    const selectedIds = selected.map((p) => p.id);
    const selectedSlugs = selected.map((p) => p.slug);
    const combined = selected.length > 1;

    // ── Report definition ──
    const reportId = LEGACY_REPORT[single(query.report)] ?? single(query.report);
    const report = REPORTS.find((r) => r.id === reportId) ?? REPORTS[0]!;
    const customDims = [single(query.group1), single(query.group2), single(query.group3)]
      .filter((x): x is Dim => x in DIM_LABELS).filter((x, i, arr) => arr.indexOf(x) === i);
    const dims: Dim[] = customDims.length ? customDims : [...report.dims];
    const googleOnly = dims.some((d) => GOOGLE_ONLY.includes(d));
    const requestedSource = single(query.source);
    const source = googleOnly ? "google" : requestedSource === "meta" || requestedSource === "google" ? requestedSource : "all";
    const period = resolvePeriod(single(query.range) || "last7", kyivDate(), single(query.from), single(query.to));
    const chosen = all(query.cols).filter((c): c is MetricKey => METRICS.some((m) => m.key === c));
    const metrics: MetricKey[] = chosen.length ? METRICS.map((m) => m.key).filter((k) => chosen.includes(k)) : report.video ? VIDEO_METRICS : DEFAULT_METRICS;
    const sortParam = single(query.sort);
    const explicitSort = sortParam !== "";
    const sort: MetricKey | "name" = sortParam === "name" ? "name" : (METRICS.some((m) => m.key === sortParam) ? sortParam as MetricKey : "spend");
    const order = single(query.order) === "asc" ? "asc" : "desc";
    const accountFilter = single(query.account);
    const search = single(query.search).trim().toLocaleLowerCase("uk-UA");

    const rows: Array<Omit<Fact, "spendUah">> = [];

    // ── Meta: ad × day facts ──
    if (source !== "google") {
      await ensureCreativeImagesTable(pool);
      const meta = await pool.query<{
        date: string; campaign: string | null; ad_group: string | null; creative: string | null;
        image: string | null; archived_image: string | null; stored_at: number | null; asset_id: string | null;
        account: string; account_currency: string | null;
        project_name: string; project_slug: string; optimization_goal: string | null; promoted_object: PromotedObject;
        metrics: Record<string, unknown>;
      }>(`SELECT d.insight_date::text AS date, c.name AS campaign, s.name AS ad_group,
            p.name AS project_name, p.slug AS project_slug,
            coalesce(m.canonical_name, a.name) AS creative, m.thumbnail_url AS image, m.archived_media_url AS archived_image,
            m.id AS asset_id, extract(epoch FROM ci.fetched_at)::bigint AS stored_at,
            aa.external_account_id AS account, coalesce(aa.currency, p.currency) AS account_currency,
            s.optimization_goal, s.raw->'promoted_object' AS promoted_object, d.metrics
          FROM daily_insights d
          LEFT JOIN campaigns c ON c.id = d.campaign_id
          LEFT JOIN ad_sets s ON s.id = d.adset_id
          LEFT JOIN ads a ON a.id = d.ad_id
          LEFT JOIN media_assets m ON m.id = d.media_asset_id
          LEFT JOIN creative_images ci ON ci.media_asset_id = m.id
          JOIN ad_accounts aa ON aa.id = d.ad_account_id
          JOIN projects p ON p.id = d.project_id AND p.workspace_id = $4::uuid
          WHERE d.project_id = ANY($1::uuid[]) AND d.insight_date BETWEEN $2::date AND $3::date`,
        [selectedIds, period.from, period.to, workspaceId]);
      for (const item of meta.rows) {
        const m = item.metrics || {};
        const rule = metaResultRule(item.optimization_goal, item.promoted_object, item.project_slug);
        const campaign = item.campaign || "Без назви";
        const creative = item.creative || "Без назви";
        const views3s = optionalNumber(m["action.video_view"]);
        rows.push({
          date: item.date, source: "meta", account: item.account, project: item.project_name,
          campaign, adGroup: item.ad_group || "—", creative, keyword: "", searchTerm: "",
          format: videoFormat("meta", campaign, creative),
          // Own permanent copy first; Meta CDN links expire within days.
          image: item.stored_at && item.asset_id
            ? (share ? "/s/" + share.token + "/img/" : "/api/creative-image/") + item.asset_id + "?v=" + item.stored_at
            : item.archived_image || item.image || null,
          spend: optionalNumber(m.spend) ?? 0, currency: item.account_currency || "USD",
          impressions: optionalNumber(m.impressions) ?? 0,
          // Link clicks, as in Ads Manager's CPC. "clicks" also counts likes and profile taps.
          clicks: optionalNumber(m.inline_link_clicks) ?? 0,
          results: metaResultValue(m, rule), resultType: rule ? rule.label : "—",
          views3s, thruplays: views3s === null ? null : optionalNumber(m["video_thruplay.video_view"]) ?? 0
        });
      }
    }

    // ── Google: exactly one grain per view, never summed across grains ──
    const grain = dims.includes("keyword") ? "keyword_day" : dims.includes("searchTerm") ? "search_term_day"
      : dims.some((d) => d === "creative" || d === "adGroup" || d === "format") || report.video ? "ad_day" : "campaign_day";
    const googleStatus = await pool.query<{ status: string; last_sync_at: Date | null; last_error: string | null }>(
      "SELECT status,last_sync_at,last_error FROM google_ads_auth WHERE workspace_id=$1 ORDER BY updated_at DESC NULLS LAST LIMIT 1",
      [workspaceId]).catch(() => ({ rows: [] as Array<{ status: string; last_sync_at: Date | null; last_error: string | null }> }));
    if (source !== "meta") {
      const google = await pool.query<{
        date: string; customer_id: string; campaign_name: string; ad_group_name: string | null; project_name: string;
        ad_name: string | null; creative_name: string | null; keyword_text: string | null; search_term: string | null;
        media_url: string | null; currency: string; format: string | null;
        spend: number; impressions: number; clicks: number; conversions: number | null;
      }>(`SELECT g.report_date::text AS date, g.customer_id, g.campaign_name, g.ad_group_name, g.ad_name, g.creative_name,
            p.name AS project_name, g.keyword_text, g.search_term, g.media_url, g.currency, g.format,
            spend::float8 AS spend, impressions::float8 AS impressions, clicks::float8 AS clicks, conversions::float8 AS conversions
          FROM google_ads_daily_facts g JOIN projects p ON p.id = g.project_id AND p.workspace_id = $5::uuid
          WHERE g.project_id = ANY($1::uuid[]) AND g.grain = $2 AND g.report_date BETWEEN $3::date AND $4::date`,
        [selectedIds, grain, period.from, period.to, workspaceId]);
      for (const item of google.rows) {
        const creative = item.creative_name || item.ad_name || item.campaign_name;
        const formatted = item.customer_id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
        rows.push({
          date: item.date, source: "google", account: formatted, project: item.project_name,
          campaign: item.campaign_name, adGroup: item.ad_group_name || "—", creative,
          keyword: item.keyword_text || "", searchTerm: item.search_term || "",
          format: videoFormat("google", item.campaign_name, creative, item.format),
          image: item.media_url, spend: item.spend, currency: item.currency,
          impressions: item.impressions, clicks: item.clicks,
          results: item.conversions, resultType: "Конверсії Google", views3s: null, thruplays: null
        });
      }
    }

    // ── Currency: everything in UAH at the NBU rate of the spend date ──
    const fx = await loadUahRates(pool, [...rows.map((r) => r.currency), "USD"], period.from, period.to);
    const accounts = Array.from(new Set(rows.map((r) => r.source + "|" + r.account))).sort();
    const facts: Fact[] = rows
      .filter((r) => !accountFilter || r.account === accountFilter)
      .filter((r) => !report.video || r.views3s !== null || /YouTube/.test(r.format))
      .filter((r) => !search || [r.campaign, r.adGroup, r.creative, r.keyword, r.searchTerm]
        .some((x) => x.toLocaleLowerCase("uk-UA").includes(search)))
      .map((r) => {
        const rate = fx.rate(r.currency, r.date);
        return { ...r, spendUah: rate === null ? null : r.spend * rate };
      });
    const tree = pivot(facts, dims);
    const usdToday = fx.rate("USD", period.to);

    // ── Freshness & completeness ──
    const lastMeta = await pool.query<{ at: Date | null; unclassified: Array<{ campaign: string; spend: number }> | null }>(
      `SELECT finished_at AS at, metadata->'unclassified' AS unclassified FROM sync_runs
       WHERE project_id = ANY($1::uuid[]) AND job_type='meta_sync' AND status='succeeded'
       ORDER BY finished_at DESC NULLS LAST LIMIT 1`, [selectedIds]);
    const metaUnassigned = lastMeta.rows[0]?.unclassified ?? [];
    const status = googleStatus.rows[0];
    const googleUnassigned = status?.last_error?.match(/Нерозподілені кампанії: (.*)$/)?.[1];
    const googleError = status?.last_error && !googleUnassigned ? status.last_error : status?.last_error?.split("Нерозподілені кампанії:")[0]?.replace(/;\s*$/, "").trim();

    const canManage = !!user && canManageWorkspace(user);
    const base = share ? "/s/" + share.token : unified ? "/dashboard" : "/projects/" + selected[0]!.id + "/analytics";
    const formKey = JSON.stringify(query);
    const notice = single(query.metaSynced)
      ? "Meta: " + (single(query.metaSynced) === "ok" ? "оновлено, рядків " + (single(query.metaRows) || "0") : single(query.metaSynced) === "partial" ? "оновлено частково" : "помилка оновлення")
      : single(query.googleAds) === "synced" ? "Google Ads: оновлено"
      : single(query.error) ? "Помилка: " + single(query.error) : "";

    return <main className="kt">
      {share && <>
        <header className="ktTop">
          <span className="ktBrand">Zvedeno</span>
          <span className="ktTopTitle">{share.label}</span>
          <span className="ktViewOnly">Лише перегляд</span>
        </header>
        {available.length > 1 && <Suspense fallback={<div className="ktBar">Напрями</div>}>
          <DirectionSwitcher basePath={base} options={available.map((p) => ({ slug: p.slug, name: p.name }))} selected={selectedSlugs} />
        </Suspense>}
      </>}
      {unified && !share && <>
        <header className="ktTop">
          <Link className="ktBrand" href="/dashboard">Zvedeno</Link>
          <span className="ktTopTitle">LOOQME · Traffic</span>
          <nav className="ktTopNav">
            <Link href="/setup">Підключення</Link>
            {canManage && <Link href="/users">Користувачі</Link>}
            {canManage && <Link href="/dashboard/shares">Поділитись</Link>}
          </nav>
          <span className="ktUser">{user?.name || user?.email}<small>{user?.role}</small></span>
          <SignOutButton className="ktLinkButton" />
        </header>
        <Suspense fallback={<div className="ktBar">Напрями</div>}>
          <DirectionSwitcher options={available.map((p) => ({ slug: p.slug, name: p.name }))} selected={selectedSlugs} />
        </Suspense>
      </>}

      <nav className="ktTabs" aria-label="Звіти">
        {REPORTS.map((tab) => <Link key={tab.id} className={"ktTab" + (tab.id === report.id && dims.join() === tab.dims.join() ? " isActive" : "")}
          href={hrefWith(base, query, { report: tab.id, group1: null, group2: null, group3: null, ...(tab.google ? { source: "google" } : report.google ? { source: null } : {}),
            ...(tab.video || report.video ? { cols: null } : {}) })}>{tab.label}</Link>)}
        <span className="ktTabsSpacer" />
        {canManage && <form action="/api/dashboard/sync-meta" method="post">
          <input type="hidden" name="projects" value={selectedSlugs.join(",")} />
          <button className="ktBtn" type="submit" title={"Останнє оновлення: " + kyivTime(lastMeta.rows[0]?.at)}>↻ Meta</button>
        </form>}
        {canManage && status && <form action="/api/integrations/google-ads/sync" method="post">
          <input type="hidden" name="projects" value={selectedSlugs.join(",")} />
          <button className="ktBtn" type="submit" title={"Останнє оновлення: " + kyivTime(status.last_sync_at)}>↻ Google</button>
        </form>}
        {canManage && !status && <Link className="ktBtn" href="/api/integrations/google-ads/connect">Підключити Google</Link>}
        {canManage && <Link className="ktBtn ktBtnAccent" href={"/dashboard/shares?projects=" + selectedSlugs.join(",")}>Поділитись</Link>}
      </nav>

      <AutoSubmitForm key={formKey} className="ktFilters">
        {unified && <input type="hidden" name="projects" value={selectedSlugs.join(",")} />}
        <input type="hidden" name="report" value={report.id} />
        {explicitSort && <input type="hidden" name="sort" value={sortParam} />}
        {explicitSort && <input type="hidden" name="order" value={order} />}
        <select name="range" defaultValue={period.preset} aria-label="Період">
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <input type="date" name="from" defaultValue={period.from} aria-label="Від" />
        <span className="ktDash">—</span>
        <input type="date" name="to" defaultValue={period.to} aria-label="До" />
        <select name="source" defaultValue={source} disabled={googleOnly} aria-label="Джерело">
          <option value="all">Meta + Google</option>
          <option value="meta">Meta Ads</option>
          <option value="google">Google Ads</option>
        </select>
        {googleOnly && <input type="hidden" name="source" value="google" />}
        <select name="account" defaultValue={accountFilter} aria-label="Кабінет">
          <option value="">Усі кабінети</option>
          {accounts.map((item) => { const [src, id] = item.split("|"); return <option key={item} value={id}>{(src === "meta" ? "Meta · " : "Google · ") + id}</option>; })}
        </select>
        <span className="ktGroupLabel">Групування</span>
        {[0, 1, 2].map((i) => <select key={i} name={"group" + (i + 1)} defaultValue={customDims[i] ?? (customDims.length ? "" : dims[i] ?? "")}
          aria-label={"Рівень " + (i + 1)} className={i > 0 && !dims[i] ? "ktMuted" : ""}>
          <option value="">{i === 0 ? "—" : "+ рівень"}</option>
          {(Object.keys(DIM_LABELS) as Dim[]).map((d) => <option key={d} value={d}>{DIM_LABELS[d]}</option>)}
        </select>)}
        <input type="search" name="search" defaultValue={single(query.search)} placeholder="Пошук: кампанія, креатив, ключ…" aria-label="Пошук" />
        <details className="ktCols">
          <summary>Колонки</summary>
          <div className="ktColsMenu">
            {METRICS.map((m) => <label key={m.key} title={m.hint}>
              <input type="checkbox" name="cols" value={m.key} defaultChecked={metrics.includes(m.key)} />{m.label}
            </label>)}
          </div>
        </details>
        <noscript><button className="ktBtn" type="submit">Застосувати</button></noscript>
      </AutoSubmitForm>

      <div className="ktBar">
        <span>{selected.map((p) => p.name).join(" + ")}</span>
        <span>{period.from} — {period.to}</span>
        <span>{dims.map((d) => DIM_LABELS[d]).join(" → ")}</span>
        <span>Meta: {kyivTime(lastMeta.rows[0]?.at)}</span>
        <span>Google: {kyivTime(status?.last_sync_at)}</span>
        {usdToday && <span title="Офіційний курс НБУ; кожен день витрат конвертується за своїм курсом">1 $ = {usdToday.toFixed(2)} ₴ (НБУ)</span>}
        {dims.length > 1 && <span className="ktBarActions">
          <button type="button" data-tree-all="open">Розгорнути все</button>
          <button type="button" data-tree-all="close">Згорнути</button>
        </span>}
      </div>
      {notice && !share && <div className="ktNotice">{notice}</div>}
      {fx.missing && <div className="ktNotice ktWarn">Курс НБУ недоступний — частина витрат показана в оригінальній валюті, CPC/CPM/CPA для них не рахуються.</div>}
      {!share && (metaUnassigned.length > 0 || googleUnassigned) && <div className="ktNotice ktWarn">
        Кампанії без напряму (не входять у жоден звіт — перейменуй, щоб назва містила GETBUZZ / HUB / REPORT / THINK):
        {metaUnassigned.length > 0 && <> Meta — {metaUnassigned.slice(0, 6).map((c) => c.campaign + " (" + c.spend.toFixed(2) + " $)").join(", ")}{metaUnassigned.length > 6 ? " …" : ""}.</>}
        {googleUnassigned && <> Google — {googleUnassigned}</>}
      </div>}
      {!share && googleError && <div className="ktNotice ktWarn">Google Ads: {googleError}</div>}

      <div className="ktTableWrap">
        <table className="ktTable" id="kt-report">
          <thead>
            <tr>
              <th className="ktName">
                <Link href={hrefWith(base, query, { sort: "name", order: sort === "name" && order === "asc" ? "desc" : "asc" })}>
                  {dims.map((d) => DIM_LABELS[d]).join(" / ")}{sort === "name" ? (order === "asc" ? " ▲" : " ▼") : ""}
                </Link>
              </th>
              {metrics.map((key) => {
                const def = METRICS.find((m) => m.key === key)!;
                const active = explicitSort && sort === key;
                return <th key={key} className="ktNum" title={def.hint}>
                  <Link href={hrefWith(base, query, { sort: key, order: active && order === "desc" ? "asc" : "desc" })}>
                    {def.label}{active ? (order === "asc" ? " ▲" : " ▼") : ""}
                  </Link>
                </th>;
              })}
            </tr>
            <tr className="ktTotal">
              <td className="ktName">Всього <small>{facts.length} рядків</small></td>
              {metrics.map((key) => <td key={key} className={"ktNum" + ((key === "results" || key === "cpa" || key === "cr") && tree.resultTypes.size > 1 ? " ktMixed" : "")}
                title={key === "results" ? resultBreakdown(tree) : undefined}>{formatMetric(tree, key)}</td>)}
            </tr>
          </thead>
          <tbody>
            <Rows node={tree} metrics={metrics} sort={sort} order={order} explicitSort={explicitSort} />
          </tbody>
        </table>
        {!facts.length && <div className="ktEmpty">
          {source === "google" && !status ? "Google Ads не підключено." : "За вибраний період і фільтри даних немає."}
        </div>}
      </div>
      {tree.resultTypes.size > 1 && <div className="ktFoot">
        «—» у результатах: у рядку змішано різні події ({Array.from(tree.resultTypes.keys()).join(", ")}). Наведи курсор, щоб побачити розбивку, або додай рівень «Тип результату».
      </div>}
      <TreeController tableId="kt-report" />
    </main>;
  } finally {
    await pool.end();
  }
}
