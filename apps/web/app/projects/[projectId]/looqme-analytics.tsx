import Link from "next/link";
import { Fragment, Suspense, type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { CLIENT } from "@zvedeno/classification";
import { createDatabase, ensureCreativeImagesTable, ensureGoogleAdsTables } from "@zvedeno/database";
import {
  DEFAULT_METRICS, DIM_LABELS, EVENTS, FILTER_FIELDS, FILTER_OPS, METRICS, PRESETS, VIDEO_METRICS,
  dateRange, defaultColumns, setDisplayCurrency, setHistoryStart, setProfitFrom, PROFIT_FROM, adLink, metaStatus, googleStatus as toGoogleStatus, weakestStatus, STATUS_LABELS, directionResult, metaRevenue, rowResult, eventLabel, filterToParam, formatMetric, googleEvents, kyivDate, leaves,
  matchesFilters, metaEvents, metricValue, optionalNumber, parseFilter, pivot, resolvePeriod, resultBreakdown, resultPartsLabel, rowResultParts, shiftDate,
  sortedChildren, videoFormat,
  type ColumnKey, type Dim, type Fact, type MetricKey, type Node
} from "@zvedeno/reporting/looqme-report";
import { canManageWorkspace, currentWorkspaceAccess, type CurrentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { loadUahRates } from "../../../lib/fx";
import { SignOutButton } from "../../components/sign-out-button";
import { DirectionSwitcher } from "../../dashboard/direction-switcher";
import { AutoSubmitForm, ColumnResizer, FilterAdd, TreeController } from "../../dashboard/report-client";
import { Overview, type BarPoint, type Kpi } from "../../dashboard/overview";
import "../../dashboard/report.css";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
/** View-only link mode: no login, fixed workspace and directions, no admin actions. */
export type ShareContext = { token: string; workspaceId: string; label: string; projectSlugs: string[] };
/** A saved custom dashboard (separate "Дашборди" section): KPI cards, charts and a compact table. */
export type DashboardContext = { id: string; name: string; query: string; canEdit: boolean };
type Props = { projectId?: string; unified?: boolean; query: Query; share?: ShareContext; dashboard?: DashboardContext };

// Directions of this deployment's client, in display order.
const ORDER: string[] = CLIENT.id === "looqme"
  ? ["looqme-getbuzz", "looqme-hub", "looqme-reports", "looqme-think"]
  : CLIENT.directions.map((d) => d.slug);
const SLUGS = new Set<string>(ORDER);
setDisplayCurrency(CLIENT.currency === "USD" ? "$" : "₴");
setHistoryStart(CLIENT.historyStart);
  setProfitFrom(CLIENT.profitFrom);
const GOOGLE_ONLY: Dim[] = ["keyword", "searchTerm"];
const MAX_GROUPS = 4;
const GROUP_PARAMS = ["group1", "group2", "group3", "group4"] as const;
// "account" is not offered: LOOQME has exactly one Meta and one Google account.
const GROUPABLE: Dim[] = CLIENT.google
  ? ["campaign", "adGroup", "creative", "status", "project", "source", "date", "month", "weekday", "format", "keyword", "searchTerm", "resultType"]
  : ["campaign", "adGroup", "creative", "status", "project", "date", "month", "weekday", "format", "resultType"];

const REPORTS: Array<{ id: string; label: string; dims: Dim[]; google?: boolean; video?: boolean }> = [
  { id: "campaigns", label: "Кампанії", dims: ["campaign"] },
  { id: "adgroups", label: "Групи", dims: ["adGroup"] },
  { id: "creatives", label: "Креативи", dims: ["creative"] },
  { id: "days", label: "Дні", dims: ["date"] },
  { id: "months", label: "Місяці", dims: ["month"] },
  { id: "creative_months", label: "Креатив × місяць", dims: ["creative", "month"] },
  { id: "directions", label: "Напрями", dims: ["project"] },
  { id: "sources", label: "Джерела", dims: ["source"] },
  ...(CLIENT.google ? [
    { id: "keywords", label: "Ключі", dims: ["keyword"] as Dim[], google: true },
    { id: "search_terms", label: "Пошукові запити", dims: ["searchTerm"] as Dim[], google: true }
  ] : []),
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

function hrefWith(base: string, query: Query, patch: Record<string, string | string[] | null>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) for (const item of all(value)) q.append(key, item);
  for (const [key, value] of Object.entries(patch)) {
    q.delete(key);
    if (value !== null) for (const item of Array.isArray(value) ? value : [value]) q.append(key, item);
  }
  return base + "?" + q.toString();
}

function groupPatch(dims: Dim[]): Record<string, string | null> {
  const patch: Record<string, string | null> = { addGroup: null, sort: null, order: null };
  GROUP_PARAMS.forEach((name, index) => { patch[name] = dims[index] ?? null; });
  return patch;
}

const isEventColumn = (key: string) => /^(ev|ce):.{1,120}$/.test(key);

/** Google video ads: the YouTube video itself is public, so anyone can watch the creative. */
function youtubeLink(thumb: string | null): { link?: string; linkRank?: number } {
  const id = thumb?.match(/^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//)?.[1];
  return id ? { link: "https://www.youtube.com/watch?v=" + id, linkRank: 4 } : {};
}

function NameCell({ node, showImage, caret }: { node: Node; showImage: boolean; caret?: ReactNode }) {
  const badge = node.sources.size === 1 && (node.dim === "campaign" || node.dim === "creative" || node.dim === "adGroup")
    ? (node.sources.has("meta") ? "M" : "G") : node.sources.size === 2 && node.dim === "creative" ? "MG" : null;
  // One flex line: only the name shrinks, so status, badge and the post link never disappear.
  return <span className="ktNameIn">
    {caret}
    {showImage && node.dim === "creative" && (node.image || node.sources.has("meta")) && (node.image
      ? <span className="ktThumb"><img src={node.image} alt="" loading="lazy" referrerPolicy="no-referrer" /></span>
      : <span className="ktThumb ktThumbEmpty" title="Прев'ю ще не завантажено — з'явиться після синхронізації" />)}
    {badge && <span className={"ktSrc ktSrc" + badge}>{badge}</span>}
    {node.status && <span className={"ktStatus ktStatus-" + node.status} title="Статус на момент останнього оновлення">{STATUS_LABELS[node.status]}</span>}
    <span className="ktLabel" title={node.label}>{node.label}</span>
    {node.dim === "creative" && node.link && <a className="ktAdLink" href={node.link} target="_blank" rel="noopener noreferrer"
      title={node.linkRank === 4 ? "Відкрити відео на YouTube" : node.linkRank === 3 ? "Відкрити пост в Instagram" : node.linkRank === 2 ? "Відкрити рекламний допис у Facebook" : "Відкрити оголошення в Ads Manager"}>
      {node.linkRank === 4 ? "YT ↗" : node.linkRank === 3 ? "IG ↗" : node.linkRank === 2 ? "FB ↗" : "AM ↗"}</a>}
  </span>;
}

function MetricCells({ node, columns }: { node: Node; columns: ColumnKey[] }) {
  return <>{columns.map((key) => {
    const mixed = (key === "results" || key === "cpa" || key === "cr") && node.resultTypes.size > 1;
    const title = key === "results" || mixed ? resultBreakdown(node)
      : key === "spend" && node.spendOriginal.size ? Array.from(node.spendOriginal).map(([c, v]) => v.toFixed(2) + " " + c).join(" + ")
      : undefined;
    const zero = key.startsWith("ev:") && metricValue(node, key) === 0;
    if (key === "results") {
      const parts = resultPartsLabel(node, mixed);
      return <td key={key} className={"ktNum ktResult" + (mixed ? " ktMixed" : "")} title={title}>
        {!mixed && formatMetric(node, key)}{parts && <small className="ktResType">{parts}</small>}
        {mixed && !parts && "—"}
      </td>;
    }
    const negative = key === "profit" && (metricValue(node, key) ?? 0) < 0;
    return <td key={key} className={"ktNum" + (mixed ? " ktMixed" : "") + (zero ? " ktZero" : "") + (negative ? " ktNeg" : "")} title={title}>{formatMetric(node, key)}</td>;
  })}</>;
}

function TreeRows({ node, columns, sort, order, explicitSort }:
  { node: Node; columns: ColumnKey[]; sort: ColumnKey | "name"; order: "asc" | "desc"; explicitSort: boolean }): ReactNode {
  const out: ReactNode[] = [];
  const walk = (current: Node, parentId: string) => {
    for (const child of sortedChildren(current, sort, order, explicitSort)) {
      const hasChildren = child.children.size > 0;
      out.push(
        <tr key={child.id} data-id={child.id} data-parent={parentId} data-depth={child.depth}
          hidden={child.depth > 1} className={"ktDepth" + Math.min(child.depth, 3)}>
          <td className="ktName" style={{ paddingLeft: 10 + (child.depth - 1) * 18 }}>
            <NameCell node={child} showImage caret={<span className={"ktCaret" + (hasChildren ? "" : " isLeaf")} {...(hasChildren ? { "data-toggle": child.id } : {})}>▸</span>} />
          </td>
          <MetricCells node={child} columns={columns} />
        </tr>
      );
      if (hasChildren) walk(child, child.id);
    }
  };
  walk(node, "t");
  return out;
}

export async function LooqmeAnalytics({ projectId, unified = false, query, share, dashboard }: Props) {
  if (dashboard) unified = true;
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
      .sort((a, b) => ORDER.indexOf(a.slug) - ORDER.indexOf(b.slug));
    // A fresh client has no directions until Facebook is connected: send the owner there instead of a 404.
    if (!available.length && unified && !share && !dashboard) redirect("/setup");
    if (!available.length) notFound();
    const requested = single(query.projects).split(",").filter(Boolean);
    const requestedAvailable = available.filter((p) => requested.includes(p.slug));
    // Unknown or not-shared directions in the URL fall back to the first allowed one.
    const selected = unified ? (requestedAvailable.length ? requestedAvailable : available.slice(0, 1)) : available;
    const selectedIds = selected.map((p) => p.id);
    const selectedSlugs = selected.map((p) => p.slug);

    // ── Report definition (Keitaro-style: a preset tab + freely editable groupings) ──
    const reportId = LEGACY_REPORT[single(query.report)] ?? single(query.report);
    const report = REPORTS.find((r) => r.id === reportId) ?? REPORTS.find((r) => r.id === CLIENT.defaultReport) ?? REPORTS[0]!;
    const isDim = (x: string): x is Dim => (GROUPABLE as string[]).includes(x);
    const customDims = [...GROUP_PARAMS.map((name) => single(query[name])), single(query.addGroup)]
      .filter(isDim).filter((x, i, arr) => arr.indexOf(x) === i).slice(0, MAX_GROUPS);
    const dims: Dim[] = customDims.length ? customDims : dashboard ? ["date"] : [...report.dims];
    const filters = all(query.f).map(parseFilter).filter((f): f is NonNullable<typeof f> => f !== null).slice(0, 12);
    const view: "flat" | "tree" = single(query.view) === "tree" ? "tree" : "flat";
    const googleOnly = dims.some((d) => GOOGLE_ONLY.includes(d));
    const requestedSource = single(query.source);
    const source = !CLIENT.google ? "meta" : googleOnly ? "google" : requestedSource === "meta" || requestedSource === "google" ? requestedSource : "all";
    const period = resolvePeriod(single(query.range) || "last7", kyivDate(), single(query.from), single(query.to));
    // Dashboards compare with the previous period of the same length.
    const periodDays = dateRange(period.from, period.to);
    const queryFrom = dashboard ? shiftDate(period.from, -periodDays.length) : period.from;
    const chosen = all(query.cols).filter((c) => METRICS.some((m) => m.key === c) || isEventColumn(c)) as ColumnKey[];
    // Each direction opens with what it is judged by (e.g. THINK: subscribers and their price; CPA: revenue, ROAS).
    const directionColumns = defaultColumns(selectedSlugs);
    const columns: ColumnKey[] = chosen.length
      ? [...METRICS.map((m) => m.key).filter((k) => chosen.includes(k)), ...chosen.filter(isEventColumn)]
      : report.video ? VIDEO_METRICS : directionColumns ?? DEFAULT_METRICS;
    const sortParam = single(query.sort);
    const explicitSort = sortParam !== "";
    const dimSort = /^d[0-3]$/.test(sortParam) ? Number(sortParam.slice(1)) : null;
    const sort: ColumnKey | "name" = sortParam === "name" || dimSort !== null ? "name"
      : (METRICS.some((m) => m.key === sortParam) || isEventColumn(sortParam) ? sortParam as ColumnKey : "spend");
    const order = single(query.order) === "asc" ? "asc" : "desc";
    const search = single(query.search).trim().toLocaleLowerCase("uk-UA");

    // Latest Meta sync: freshness, custom conversion names, unassigned campaigns.
    const lastMeta = await pool.query<{
      at: Date | null; unclassified: Array<{ campaign: string; spend: number }> | null; names: Record<string, string> | null;
    }>(`SELECT finished_at AS at, metadata->'unclassified' AS unclassified, metadata->'customConversions' AS names FROM sync_runs
       WHERE project_id = ANY($1::uuid[]) AND job_type='meta_sync' AND status='succeeded'
       ORDER BY finished_at DESC NULLS LAST LIMIT 1`, [selectedIds]);
    const customNames = lastMeta.rows[0]?.names ?? {};

    type Row = Omit<Fact, "spendUah" | "results" | "resultType"> & { slug: string; events: Record<string, number>; revenue?: number };
    const rows: Row[] = [];

    // ── Meta: ad × day facts ──
    if (source !== "google") {
      await ensureCreativeImagesTable(pool);
      const meta = await pool.query<{
        date: string; campaign: string | null; ad_group: string | null; creative: string | null;
        image: string | null; archived_image: string | null; stored_at: number | null; asset_id: string | null;
        account: string; account_currency: string | null; project_name: string; project_slug: string;
        metrics: Record<string, unknown>; ig_link: string | null; story_id: string | null; ad_ext: string | null;
        c_status: string | null; s_status: string | null; a_status: string | null;
      }>(`SELECT d.insight_date::text AS date, c.name AS campaign, s.name AS ad_group,
            coalesce(c.effective_status, c.status) AS c_status, coalesce(s.raw->>'effective_status', s.status) AS s_status,
            coalesce(a.raw->>'effective_status', a.status) AS a_status,
            a.raw->'creative'->>'instagram_permalink_url' AS ig_link, a.raw->'creative'->>'effective_object_story_id' AS story_id,
            a.external_ad_id AS ad_ext,
            p.name AS project_name, p.slug AS project_slug,
            coalesce(m.canonical_name, a.name) AS creative, m.thumbnail_url AS image, m.archived_media_url AS archived_image,
            m.id AS asset_id, extract(epoch FROM ci.fetched_at)::bigint AS stored_at,
            aa.external_account_id AS account, coalesce(aa.currency, p.currency) AS account_currency, d.metrics
          FROM daily_insights d
          LEFT JOIN campaigns c ON c.id = d.campaign_id
          LEFT JOIN ad_sets s ON s.id = d.adset_id
          LEFT JOIN ads a ON a.id = d.ad_id
          LEFT JOIN media_assets m ON m.id = d.media_asset_id
          LEFT JOIN creative_images ci ON ci.media_asset_id = m.id
          JOIN ad_accounts aa ON aa.id = d.ad_account_id
          JOIN projects p ON p.id = d.project_id AND p.workspace_id = $4::uuid
          WHERE d.project_id = ANY($1::uuid[]) AND d.insight_date BETWEEN $2::date AND $3::date`,
        [selectedIds, queryFrom, period.to, workspaceId]);
      for (const item of meta.rows) {
        const m = item.metrics || {};
        const campaign = item.campaign || "Без назви";
        const creative = item.creative || "Без назви";
        const views3s = optionalNumber(m["action.video_view"]);
        const link = adLink({ instagram: item.ig_link, story: item.story_id, account: item.account, adId: item.ad_ext });
        rows.push({
          link: link.link, linkRank: link.rank,
          campaignStatus: metaStatus(item.c_status), adGroupStatus: metaStatus(item.s_status), adStatus: metaStatus(item.a_status),
          date: item.date, source: "meta", account: item.account, project: item.project_name, slug: item.project_slug,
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
          events: metaEvents(m, customNames),
          revenue: metaRevenue(m),
          views3s, thruplays: views3s === null ? null : optionalNumber(m["video_thruplay.video_view"]) ?? 0
        });
      }
    }

    // ── Google: exactly one grain per view, never summed across grains ──
    const grain = dims.includes("keyword") ? "keyword_day" : dims.includes("searchTerm") ? "search_term_day"
      : dims.some((d) => d === "creative" || d === "adGroup" || d === "format" || d === "status") || report.video ? "ad_day" : "campaign_day";
    // Missing Google tables must never take the whole report down.
    const googleReady = await ensureGoogleAdsTables(pool).then(() => true).catch((error) => {
      console.error("Google Ads tables unavailable", error instanceof Error ? error.message : "unknown");
      return false;
    });
    const googleStatus = await pool.query<{ status: string; last_sync_at: Date | null; last_error: string | null }>(
      "SELECT status,last_sync_at,last_error FROM google_ads_auth WHERE workspace_id=$1 ORDER BY updated_at DESC NULLS LAST LIMIT 1",
      [workspaceId]).catch(() => ({ rows: [] as Array<{ status: string; last_sync_at: Date | null; last_error: string | null }> }));
    if (CLIENT.google && source !== "meta" && googleReady) {
      const google = await pool.query<{
        date: string; customer_id: string; campaign_name: string; ad_group_name: string | null; project_name: string; project_slug: string;
        ad_name: string | null; creative_name: string | null; keyword_text: string | null; search_term: string | null;
        media_url: string | null; currency: string; format: string | null; conv: Record<string, unknown> | null;
        spend: number; impressions: number; clicks: number;
        c_status: string | null; c_extra: string | null; g_status: string | null; a_status: string | null; a_extra: string | null; known: boolean;
      }>(`SELECT g.report_date::text AS date, g.customer_id, g.campaign_name, g.ad_group_name, g.ad_name, g.creative_name,
            sc.status AS c_status, sc.extra AS c_extra, sg.status AS g_status, sa.status AS a_status, sa.extra AS a_extra,
            EXISTS (SELECT 1 FROM google_ads_status k WHERE k.workspace_id = $5::uuid) AS known,
            p.name AS project_name, p.slug AS project_slug, g.keyword_text, g.search_term, g.media_url, g.currency, g.format,
            g.raw->'conv' AS conv, spend::float8 AS spend, impressions::float8 AS impressions, clicks::float8 AS clicks
          FROM google_ads_daily_facts g JOIN projects p ON p.id = g.project_id AND p.workspace_id = $5::uuid
          LEFT JOIN google_ads_status sc ON sc.workspace_id = g.workspace_id AND sc.customer_id = g.customer_id AND sc.level = 'campaign' AND sc.entity_id = g.campaign_id
          LEFT JOIN google_ads_status sg ON sg.workspace_id = g.workspace_id AND sg.customer_id = g.customer_id AND sg.level = 'ad_group' AND sg.entity_id = g.ad_group_id
          LEFT JOIN google_ads_status sa ON sa.workspace_id = g.workspace_id AND sa.customer_id = g.customer_id AND sa.level = 'ad' AND sa.entity_id = g.ad_id
          WHERE g.project_id = ANY($1::uuid[]) AND g.grain = $2 AND g.report_date BETWEEN $3::date AND $4::date`,
        [selectedIds, grain, queryFrom, period.to, workspaceId]);
      for (const item of google.rows) {
        const creative = item.creative_name || item.ad_name || item.campaign_name;
        rows.push({
          date: item.date, source: "google", account: item.customer_id, project: item.project_name, slug: item.project_slug,
          campaign: item.campaign_name, adGroup: item.ad_group_name || "—", creative,
          keyword: item.keyword_text || "", searchTerm: item.search_term || "",
          format: videoFormat("google", item.campaign_name, creative, item.format),
          image: item.media_url, ...youtubeLink(item.media_url), spend: item.spend, currency: item.currency,
          ...(item.known ? (() => {
            // Google keeps each level's own status; cascade it like Meta's effective_status.
            const campaignStatus = toGoogleStatus(item.c_status, item.c_extra);
            const adGroupStatus = item.ad_group_name ? weakestStatus(campaignStatus, toGoogleStatus(item.g_status)) : null;
            const adStatus = item.ad_name || item.creative_name ? weakestStatus(adGroupStatus ?? campaignStatus, toGoogleStatus(item.a_status, item.a_extra)) : null;
            return { campaignStatus, adGroupStatus, adStatus };
          })() : {}),
          impressions: item.impressions, clicks: item.clicks,
          events: googleEvents(item.conv), views3s: null, thruplays: null
        });
      }
    }

    // ── Results: one definition per direction, chosen from the events present ──
    const totalsBySlug = new Map<string, Record<string, number>>();
    for (const row of rows) {
      if (row.date < period.from) continue;
      const totals = totalsBySlug.get(row.slug) ?? {};
      for (const [id, value] of Object.entries(row.events)) totals[id] = (totals[id] ?? 0) + value;
      totalsBySlug.set(row.slug, totals);
    }
    const resultBySlug = new Map(selected.map((p) => [p.slug, directionResult(p.slug, totalsBySlug.get(p.slug) ?? {})]));

    // ── Currency: everything in UAH at the NBU rate of the spend date ──
    const fx = await loadUahRates(pool, [...rows.map((r) => r.currency), "USD"], queryFrom, period.to);
    const allFacts: Fact[] = rows
      .filter((r) => !report.video || r.views3s !== null || /YouTube/.test(r.format))
      .filter((r) => !search || [r.campaign, r.adGroup, r.creative, r.keyword, r.searchTerm]
        .some((x) => x.toLocaleLowerCase("uk-UA").includes(search)))
      .map((r) => {
        // NBU rates are per UAH; a USD report divides by the USD rate of the same day
        // (a USD account therefore keeps its exact amounts).
        const toUah = fx.rate(r.currency, r.date);
        const usd = CLIENT.currency === "USD" && r.currency !== "USD" ? fx.rate("USD", r.date) : null;
        const rate = CLIENT.currency === "USD"
          ? (r.currency === "USD" ? 1 : toUah === null || !usd ? null : toUah / usd)
          : toUah;
        const result = resultBySlug.get(r.slug);
        return {
          ...r, spendUah: rate === null ? null : r.spend * rate,
          revenueUah: rate === null ? 0 : (r.revenue ?? 0) * rate,
          results: result ? rowResult(result, r.events) : null,
          resultParts: result ? rowResultParts(result, r.events) : {},
          resultType: result?.label ?? "—"
        };
      })
      .filter((f) => matchesFilters(f, filters));
    const facts = allFacts.filter((f) => f.date >= period.from);
    const prevFacts = allFacts.filter((f) => f.date < period.from);
    const tree = pivot(facts, dims);
    const usdToday = fx.rate("USD", period.to);
    // Every known conversion is always offered (e.g. subscribers for a lead campaign), plus any other event with data.
    const canonicalIds = new Set(EVENTS.map((e) => e.id));
    const conversionList: Array<[string, number]> = [
      ...EVENTS.map((e) => [e.id, tree.events.get(e.id) ?? 0] as [string, number]),
      ...Array.from(tree.events.entries()).filter(([id, value]) => !canonicalIds.has(id) && value > 0).sort((a, b) => b[1] - a[1])
    ];
    const resultLabels = Array.from(new Set(selected.map((p) => resultBySlug.get(p.slug)?.label ?? "—")));
    const resultLabel = resultLabels.length === 1 ? resultLabels[0]! : null;
    const COST_LABELS: Record<string, string> = { ig_follows: "Ціна підписника IG", yt_subscribers: "Ціна підписника YT", ig_profile_visit: "Ціна відвідування" };
    const columnLabel = (key: ColumnKey) => key.startsWith("ev:") ? eventLabel(key.slice(3), customNames)
      : key.startsWith("ce:") ? COST_LABELS[key.slice(3)] ?? "Ціна: " + eventLabel(key.slice(3), customNames)
      : key === "cpa" ? "Ціна результату"
      : METRICS.find((m) => m.key === key)!.label;
    const columnHint = (key: ColumnKey) => key.startsWith("ev:") ? "Кількість подій"
      : key.startsWith("ce:") ? "Витрати платформи, яка дає цю подію (Meta для Instagram, Google для YouTube) / кількість подій"
      : METRICS.find((m) => m.key === key)!.hint;

    const metaUnassigned = lastMeta.rows[0]?.unclassified ?? [];
    const status = googleStatus.rows[0];
    const googleUnassigned = status?.last_error?.match(/Нерозподілені кампанії: (.*)$/)?.[1];
    const googleError = status?.last_error && !googleUnassigned ? status.last_error : status?.last_error?.split("Нерозподілені кампанії:")[0]?.replace(/;\s*$/, "").trim();

    const canManage = !!user && canManageWorkspace(user);
    const base = share ? "/s/" + share.token : dashboard ? "/dashboards/" + dashboard.id : unified ? "/dashboard" : "/projects/" + selected[0]!.id + "/analytics";
    const formKey = JSON.stringify(query);
    const notice = single(query.metaSynced)
      ? "Meta: " + (single(query.metaSynced) === "ok" ? "оновлено, рядків " + (single(query.metaRows) || "0") : single(query.metaSynced) === "partial" ? "оновлено частково" : "помилка оновлення")
      : single(query.googleAds) === "synced" ? "Google Ads: оновлено"
      : single(query.error) ? "Помилка: " + single(query.error) : "";

    // Flat (Keitaro) rows: every combination of the chosen groupings, e.g. campaign → creative pairs.
    const flat = view === "flat" || dims.length === 1;
    const flatRows = flat ? leaves(tree).sort((a, b) => {
      const dir = order === "asc" ? 1 : -1;
      if (dimSort !== null) return dir * (a.path[dimSort]?.label ?? "").localeCompare(b.path[dimSort]?.label ?? "", "uk-UA", { numeric: true });
      if (!explicitSort && (dims[0] === "date" || dims[0] === "month")) {
        const byDate = b.path[0]!.label.localeCompare(a.path[0]!.label);
        if (byDate) return byDate;
      }
      const key = sort === "name" ? "spend" : sort;
      const x = metricValue(a.node, key), y = metricValue(b.node, key);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (sort === "name" ? -1 : dir) * (x - y);
    }) : [];

    const sortLink = (key: string, active: boolean) => hrefWith(base, query, { sort: key, order: active && order === "desc" ? "asc" : "desc" });
    const arrow = (active: boolean) => active ? (order === "asc" ? " ▲" : " ▼") : "";
    const definitions = selected.map((p) => [p.name, resultBySlug.get(p.slug)?.label ?? "—"] as const);

    // ── Dashboard: KPI per direction vs the previous period + charts by the first grouping ──
    let overview: ReactNode = null;
    if (dashboard) {
      const byProject = pivot(facts, ["project"]), prevByProject = pivot(prevFacts, ["project"]);
      const find = (root: Node, name: string) => Array.from(root.children.values()).find((n) => n.label === name);
      const kpis: Kpi[] = selected.map((p) => {
        const cur = find(byProject, p.name), prev = find(prevByProject, p.name);
        return {
          name: p.name, resultLabel: resultBySlug.get(p.slug)?.label ?? "—", parts: cur ? resultPartsLabel(cur) : "",
          spend: cur?.spendUah ?? 0, results: cur ? metricValue(cur, "results") : 0,
          impressions: cur?.impressions ?? 0, clicks: cur?.clicks ?? 0,
          prev: {
            spend: prev?.spendUah ?? 0, results: prev ? metricValue(prev, "results") : 0,
            impressions: prev?.impressions ?? 0, clicks: prev?.clicks ?? 0
          }
        };
      });
      const first = dims[0]!;
      const byFirst = pivot(facts, [first]);
      const nodes = Array.from(byFirst.children.values());
      const ordered: Array<{ key: string; label: string; node: Node | undefined }> = first === "date"
        ? periodDays.map((date) => ({ key: date, label: date.slice(8, 10) + "." + date.slice(5, 7), node: nodes.find((n) => n.label === date) }))
        : first === "month" || first === "weekday"
          ? nodes.sort((a, b) => a.label.localeCompare(b.label)).map((n) => ({ key: n.label, label: n.label, node: n }))
          : nodes.sort((a, b) => b.spendUah - a.spendUah).slice(0, 12).map((n) => ({ key: n.label, label: n.label, node: n }));
      const eventCols = columns.filter((c) => c.startsWith("ev:"));
      const points: BarPoint[] = ordered.map(({ key, label, node }) => ({
        key, label,
        spend: node?.spendUah ?? 0,
        results: node ? metricValue(node, "results") : 0,
        extra: Object.fromEntries(eventCols.map((c) => [c, node ? metricValue(node, c) ?? 0 : 0]))
      }));
      overview = <Overview kpis={kpis} points={points} by={DIM_LABELS[first]}
        resultsComparable={resultLabel !== null} resultLabel={resultLabel ?? ""}
        extra={eventCols.map((c) => ({ key: c, label: eventLabel(c.slice(3), customNames) }))} />;
    }

    const canEdit = !!user && user.role !== "viewer";
    const swapGroups = (a: number, b: number) => hrefWith(base, query, groupPatch(dims.map((x, j) => j === a ? dims[b]! : j === b ? dims[a]! : x)));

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
          <span className="ktTopTitle">{CLIENT.brand}</span>
          <nav className="ktTopNav ktTopNavMain">
            <Link className={dashboard ? "" : "isActive"} href="/dashboard">Звіт</Link>
            <Link className={dashboard ? "isActive" : ""} href="/dashboards">Дашборди</Link>
          </nav>
          <nav className="ktTopNav">
            <Link href="/setup">Підключення</Link>
            {canManage && <Link href="/users">Користувачі</Link>}
            {canManage && <Link href="/dashboard/shares">Поділитись</Link>}
          </nav>
          <span className="ktUser">{user?.name || user?.email}<small>{user?.role}</small></span>
          <SignOutButton className="ktLinkButton" />
        </header>
        {!dashboard && <Suspense fallback={<div className="ktBar">Напрями</div>}>
          <DirectionSwitcher options={available.map((p) => ({ slug: p.slug, name: p.name }))} selected={selectedSlugs}
            groups={CLIENT.groups.map((g) => ({ label: g.label, slugs: g.slugs.filter((slug) => available.some((p) => p.slug === slug)) })).filter((g) => g.slugs.length)} />
        </Suspense>}
      </>}

      {dashboard && <div className="dbHead">
        <Link className="dbBack" href="/dashboards">← Усі дашборди</Link>
        <h1>{dashboard.name}</h1>
        <span className="dbMeta">{selected.map((p) => p.name).join(" + ")} · розбивка: {DIM_LABELS[dims[0]!]}</span>
        <AutoSubmitForm key={formKey} className="dbPeriod">
          <select name="range" defaultValue={period.preset} aria-label="Період">
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <input type="date" name="from" defaultValue={period.from} aria-label="Від" />
          <span className="ktDash">—</span>
          <input type="date" name="to" defaultValue={period.to} aria-label="До" />
        </AutoSubmitForm>
        <Link className="ktBtn" href={"/dashboard?" + dashboard.query}>Відкрити у звіті</Link>
      </div>}

      {!dashboard && <>

      <nav className="ktTabs" aria-label="Звіти">
        {REPORTS.map((tab) => <Link key={tab.id} className={"ktTab" + (tab.id === report.id && dims.join() === tab.dims.join() ? " isActive" : "")}
          href={hrefWith(base, query, { report: tab.id, ...groupPatch([]), view: null, f: null, ...(tab.google ? { source: "google" } : report.google ? { source: null } : {}),
            ...(tab.video || report.video ? { cols: null } : {}) })}>{tab.label}</Link>)}
        <span className="ktTabsSpacer" />
        {canManage && <form action="/api/dashboard/sync-meta" method="post">
          <input type="hidden" name="projects" value={selectedSlugs.join(",")} />
          <button className="ktBtn" type="submit" title={"Останнє оновлення: " + kyivTime(lastMeta.rows[0]?.at)}>↻ Meta</button>
        </form>}
        {CLIENT.google && canManage && status && <form action="/api/integrations/google-ads/sync" method="post">
          <input type="hidden" name="projects" value={selectedSlugs.join(",")} />
          <button className="ktBtn" type="submit" title={"Останнє оновлення: " + kyivTime(status.last_sync_at)}>↻ Google</button>
        </form>}
        {CLIENT.google && canManage && !status && <Link className="ktBtn" href="/api/integrations/google-ads/connect">Підключити Google</Link>}
        {canManage && <Link className="ktBtn ktBtnAccent" href={"/dashboard/shares?projects=" + selectedSlugs.join(",")}>Поділитись</Link>}
      </nav>

      <AutoSubmitForm key={formKey} className="ktFilters">
        {unified && <input type="hidden" name="projects" value={selectedSlugs.join(",")} />}
        <input type="hidden" name="report" value={report.id} />
        {filters.map((f, i) => <input key={"f" + i} type="hidden" name="f" value={filterToParam(f)} />)}
        {dims.length > 1 && <input type="hidden" name="view" value={view} />}
        {explicitSort && <input type="hidden" name="sort" value={sortParam} />}
        {explicitSort && <input type="hidden" name="order" value={order} />}
        <select name="range" defaultValue={period.preset} aria-label="Період">
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <input type="date" name="from" defaultValue={period.from} aria-label="Від" />
        <span className="ktDash">—</span>
        <input type="date" name="to" defaultValue={period.to} aria-label="До" />
        {CLIENT.google && <select name="source" defaultValue={source} disabled={googleOnly} aria-label="Джерело">
          <option value="all">Meta + Google</option>
          <option value="meta">Meta Ads</option>
          <option value="google">Google Ads</option>
        </select>}
        {googleOnly && <input type="hidden" name="source" value="google" />}
        <input type="search" name="search" defaultValue={single(query.search)} placeholder="Пошук: кампанія, креатив, ключ…" aria-label="Пошук" />
        <details className="ktCols">
          <summary>Метрики</summary>
          <div className="ktColsMenu">
            <div className="ktColsTitle">Метрики</div>
            {METRICS.map((m) => <label key={m.key} title={m.hint}>
              <input type="checkbox" name="cols" value={m.key} defaultChecked={columns.includes(m.key)} />
              {m.key === "results" && resultLabel ? "Результати (" + resultLabel + ")" : m.label}
            </label>)}
          </div>
        </details>
        <details className="ktCols">
          <summary>Конверсії</summary>
          <div className="ktColsMenu">
            <div className="ktColsHint">Результат напряму: <b>{resultLabel ?? definitions.map(([name, label]) => name + " — " + label).join("; ")}</b>. Тут можна додати будь-яку іншу подію — напр. підписників для лідової кампанії.</div>
            <div className="ktColsTitle">Подія за період <small>к-сть · ціна</small></div>
            {conversionList.map(([id, total]) => <div key={id} className={"ktColsEvent" + (total ? "" : " isEmpty")} title={eventLabel(id, customNames) + ": " + Math.round(total * 100) / 100}>
              <span>{eventLabel(id, customNames)} <small>{Math.round(total * 100) / 100}</small></span>
              <input type="checkbox" name="cols" value={"ev:" + id} defaultChecked={columns.includes(("ev:" + id) as ColumnKey)} aria-label="Кількість" />
              <input type="checkbox" name="cols" value={"ce:" + id} defaultChecked={columns.includes(("ce:" + id) as ColumnKey)} aria-label="Ціна" />
            </div>)}
          </div>
        </details>
        <noscript><button className="ktBtn" type="submit">Застосувати</button></noscript>

        <div className="ktGroups" aria-label="Групування">
          <span className="ktGroupLabel">Групування</span>
          {dims.map((d, i) => <Fragment key={i}>
            {i > 0 && <Link className="ktSwap" title={"Поміняти місцями: " + DIM_LABELS[dims[i - 1]!] + " ⇄ " + DIM_LABELS[d]} href={swapGroups(i - 1, i)}>⇄</Link>}
            <label className="ktGroupSel">
              <small>{i + 1}</small>
              <select name={GROUP_PARAMS[i]} defaultValue={d} aria-label={"Рівень " + (i + 1)}>
                {dims.length > 1 && <option value="">— прибрати рівень</option>}
                {GROUPABLE.filter((x) => x === d || (!dims.includes(x) && !(GOOGLE_ONLY.includes(x) && dims.some((y) => y !== d && GOOGLE_ONLY.includes(y)))))
                  .map((x) => <option key={x} value={x}>{DIM_LABELS[x]}</option>)}
              </select>
            </label>
          </Fragment>)}
          {dims.length < MAX_GROUPS && <label className="ktGroupSel ktGroupAdd">
            <small>{dims.length + 1}</small>
            <select name={GROUP_PARAMS[dims.length]} defaultValue="" aria-label="Додати рівень групування">
              <option value="">+ додати рівень</option>
              {GROUPABLE.filter((d) => !dims.includes(d) && !(GOOGLE_ONLY.includes(d) && dims.some((x) => GOOGLE_ONLY.includes(x))))
                .map((d) => <option key={d} value={d}>{DIM_LABELS[d]}</option>)}
            </select>
          </label>}
          {dims.length > 1 && <span className="ktViewSwitch">
            <Link className={flat ? "isActive" : ""} href={hrefWith(base, query, { view: "flat" })} title="Кожна комбінація рівнів — окремий рядок">Таблиця</Link>
            <Link className={!flat ? "isActive" : ""} href={hrefWith(base, query, { view: "tree" })} title="Рівні вкладені один в одний, розгортаються">Дерево</Link>
          </span>}
        </div>
      </AutoSubmitForm>

      <div className="ktFilterRow" aria-label="Фільтри">
        <span className="ktGroupLabel">Фільтри</span>
        {filters.map((f, i) => <span key={i} className="ktChip ktFilterChip">
          <span className="ktChipName">{DIM_LABELS[f.field]} {FILTER_OPS.find((o) => o.id === f.op)!.label} «{f.value}»</span>
          <Link className="ktChipBtn ktChipX" title="Прибрати фільтр" href={hrefWith(base, query, { f: filters.filter((_, j) => j !== i).map(filterToParam), v: null })}>×</Link>
        </span>)}
        <FilterAdd fields={FILTER_FIELDS.filter((f) => f !== "project" || selected.length > 1).map((f) => ({ id: f, label: DIM_LABELS[f] }))} ops={FILTER_OPS} />
        {filters.length > 1 && <Link className="ktClear" href={hrefWith(base, query, { f: null, v: null })}>Скинути всі</Link>}
      </div>
      </>}

      <div className="ktBar">
        <span>{selected.map((p) => p.name).join(" + ")}</span>
        <span>{period.from} — {period.to}</span>
        <span title="Що рахується в колонці «Результати»">Результат: {definitions.map(([name, label]) => (selected.length > 1 ? name + " — " : "") + label).join(" · ")}</span>
        <span>Meta: {kyivTime(lastMeta.rows[0]?.at)}</span>
        {CLIENT.google && <span>Google: {kyivTime(status?.last_sync_at)}</span>}
        {usdToday && CLIENT.currency === "UAH" && <span title="Офіційний курс НБУ; кожен день витрат конвертується за своїм курсом">1 $ = {usdToday.toFixed(2)} ₴</span>}
        {!flat && <span className="ktBarActions">
          <button type="button" data-tree-all="open">Розгорнути все</button>
          <button type="button" data-tree-all="close">Згорнути</button>
        </span>}
      </div>
      {notice && !share && <div className="ktNotice">{notice}</div>}
      {fx.missing && <div className="ktNotice ktWarn">Курс НБУ недоступний — частина витрат показана в оригінальній валюті, CPC/CPM/CPA для них не рахуються.</div>}
      {!share && !dashboard && (metaUnassigned.length > 0 || googleUnassigned) && <div className="ktNotice ktWarn">
        Кампанії без напряму (не входять у жоден звіт — перейменуй, щоб назва містила GETBUZZ / HUB / REPORT / THINK):
        {metaUnassigned.length > 0 && <> Meta — {metaUnassigned.slice(0, 6).map((c) => c.campaign + " (" + c.spend.toFixed(2) + " $)").join(", ")}{metaUnassigned.length > 6 ? " …" : ""}.</>}
        {googleUnassigned && <> Google — {googleUnassigned}</>}
      </div>}
      {!share && googleError && <div className="ktNotice ktWarn">Google Ads: {googleError}</div>}
      {overview}

      <div className="ktTableWrap">
        <table className={"ktTable" + (dims.every((d) => ["date", "month", "weekday", "source", "project", "resultType", "format"].includes(d)) ? " ktShortNames" : "")} id="kt-report">
          <thead>
            <tr>
              {flat
                ? dims.map((d, i) => <th key={d} className={"ktName" + (i > 0 ? " ktDimCol" : "")}>
                    <Link href={sortLink("d" + i, dimSort === i)}>{DIM_LABELS[d]}{arrow(dimSort === i)}</Link>
                  </th>)
                : <th className="ktName">
                    <Link href={sortLink("name", sort === "name")}>{dims.map((d) => DIM_LABELS[d]).join(" / ")}{arrow(sort === "name")}</Link>
                  </th>}
              {columns.map((key) => {
                const active = explicitSort && sort === key;
                return <th key={key} className="ktNum" title={columnHint(key)}>
                  <Link href={sortLink(key, active)}>{columnLabel(key)}{arrow(active)}</Link>
                  {key === "results" && <small className="ktThSub">{resultLabel ?? "різні за напрямами"}</small>}
                  {key === "profit" && PROFIT_FROM && <small className="ktThSub">з {PROFIT_FROM.split("-").reverse().join(".")}</small>}
                </th>;
              })}
            </tr>
            <tr className="ktTotal">
              <td className="ktName" colSpan={flat ? dims.length : 1}>Всього <small>{flat ? flatRows.length + " рядків" : facts.length + " фактів"}</small></td>
              <MetricCells node={tree} columns={columns} />
            </tr>
          </thead>
          <tbody>
            {flat
              ? flatRows.map(({ node, path }) => <tr key={node.id}>
                  {path.map((cell, i) => <td key={i} className={"ktName" + (i > 0 ? " ktDimCol" : "")}><NameCell node={cell} showImage /></td>)}
                  <MetricCells node={node} columns={columns} />
                </tr>)
              : <TreeRows node={tree} columns={columns} sort={sort} order={order} explicitSort={explicitSort} />}
          </tbody>
        </table>
        {!facts.length && <div className="ktEmpty">
          {source === "google" && !status ? "Google Ads не підключено." : "За вибраний період і фільтри даних немає."}
        </div>}
      </div>
      {tree.resultTypes.size > 1 && <div className="ktFoot">
        Рядки, де змішано напрями з різними результатами ({Array.from(tree.resultTypes.keys()).join(", ")}), показують розбивку замість суми. Щоб бачити суму по кожному, додай групування «Напрям».
      </div>}
      <TreeController tableId="kt-report" />
      <ColumnResizer tableId="kt-report" />
    </main>;
  } finally {
    await pool.end();
  }
}
