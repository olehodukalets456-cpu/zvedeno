/**
 * Pure LOOQME tracker report core (Keitaro-style): facts → grouped tree → metrics.
 * No I/O here, so every rule is unit-tested (tests/looqme-report.test.mjs).
 */

export type Channel = "meta" | "google";

export type Dim =
  | "project" | "source" | "account" | "campaign" | "adGroup" | "creative"
  | "keyword" | "searchTerm" | "date" | "month" | "weekday" | "format" | "resultType";

export const DIM_LABELS: Record<Dim, string> = {
  project: "Напрям",
  source: "Джерело",
  account: "Кабінет",
  campaign: "Кампанія",
  adGroup: "Група оголошень",
  creative: "Креатив",
  keyword: "Ключове слово",
  searchTerm: "Пошуковий запит",
  date: "День",
  month: "Місяць",
  weekday: "День тижня",
  format: "Формат",
  resultType: "Тип результату"
};

export type Fact = {
  date: string;
  source: Channel;
  account: string;
  project: string;
  campaign: string;
  adGroup: string;
  creative: string;
  keyword: string;
  searchTerm: string;
  format: string;
  image: string | null;
  /** Spend converted to UAH; null when no exchange rate could be found. */
  spendUah: number | null;
  spend: number;
  currency: string;
  impressions: number;
  clicks: number;
  results: number | null;
  resultType: string;
  views3s: number | null;
  thruplays: number | null;
};

export type MetricKey =
  | "spend" | "impressions" | "clicks" | "ctr" | "cpc" | "cpm"
  | "results" | "cr" | "cpa" | "views3s" | "hookRate" | "thruplays" | "holdRate";

export const METRICS: Array<{ key: MetricKey; label: string; hint: string }> = [
  { key: "spend", label: "Витрати", hint: "Витрати в гривнях (USD → UAH за курсом НБУ на дату витрати)" },
  { key: "impressions", label: "Покази", hint: "Покази" },
  { key: "clicks", label: "Кліки", hint: "Meta: кліки за посиланням. Google: кліки" },
  { key: "ctr", label: "CTR", hint: "Кліки / покази" },
  { key: "cpc", label: "CPC", hint: "Витрати / кліки" },
  { key: "cpm", label: "CPM", hint: "Витрати за 1000 показів" },
  { key: "results", label: "Результати", hint: "Подія, на яку оптимізована група оголошень (як у Ads Manager)" },
  { key: "cr", label: "CR", hint: "Результати / кліки" },
  { key: "cpa", label: "CPA", hint: "Витрати / результати" },
  { key: "views3s", label: "Перегл. 3с", hint: "Meta: перегляди відео ≥3 с" },
  { key: "hookRate", label: "Hook", hint: "Перегляди 3с / покази відео" },
  { key: "thruplays", label: "ThruPlay", hint: "Meta: перегляди до 15 с або до кінця" },
  { key: "holdRate", label: "Hold", hint: "ThruPlay / перегляди 3с" }
];

export const DEFAULT_METRICS: MetricKey[] = ["spend", "impressions", "clicks", "ctr", "cpc", "cpm", "results", "cr", "cpa"];
export const VIDEO_METRICS: MetricKey[] = ["spend", "impressions", "views3s", "hookRate", "thruplays", "holdRate", "clicks", "results", "cpa"];

/* ───────────── Meta "Results" exactly like Ads Manager ───────────── */

type ResultRule = { label: string; keys: string[] };

const PIXEL_EVENTS: Record<string, ResultRule> = {
  COMPLETE_REGISTRATION: { label: "Реєстрації", keys: ["action.offsite_conversion.fb_pixel_complete_registration", "action.omni_complete_registration", "action.complete_registration"] },
  LEAD: { label: "Ліди", keys: ["action.offsite_conversion.fb_pixel_lead", "action.lead", "action.onsite_conversion.lead_grouped"] },
  PURCHASE: { label: "Покупки", keys: ["action.offsite_conversion.fb_pixel_purchase", "action.omni_purchase", "action.purchase"] },
  CONTENT_VIEW: { label: "Перегляди контенту", keys: ["action.offsite_conversion.fb_pixel_view_content", "action.omni_view_content", "action.view_content"] },
  SUBSCRIBE: { label: "Підписки", keys: ["action.subscribe_total", "action.offsite_conversion.fb_pixel_subscribe", "action.subscribe"] },
  START_TRIAL: { label: "Пробні періоди", keys: ["action.start_trial_total", "action.offsite_conversion.fb_pixel_start_trial", "action.start_trial"] },
  CONTACT: { label: "Контакти", keys: ["action.contact_total", "action.offsite_conversion.fb_pixel_contact", "action.contact"] },
  INITIATED_CHECKOUT: { label: "Оформлення", keys: ["action.offsite_conversion.fb_pixel_initiate_checkout", "action.omni_initiated_checkout", "action.initiate_checkout"] },
  ADD_TO_CART: { label: "Додано в кошик", keys: ["action.offsite_conversion.fb_pixel_add_to_cart", "action.omni_add_to_cart", "action.add_to_cart"] }
};

const GOALS: Record<string, ResultRule | null> = {
  LEAD_GENERATION: { label: "Ліди (форми)", keys: ["action.onsite_conversion.lead_grouped", "action.leadgen_grouped", "action.lead"] },
  QUALITY_LEAD: { label: "Ліди (форми)", keys: ["action.onsite_conversion.lead_grouped", "action.leadgen_grouped", "action.lead"] },
  LINK_CLICKS: { label: "Кліки за посиланням", keys: ["action.link_click", "inline_link_clicks"] },
  LANDING_PAGE_VIEWS: { label: "Перегляди лендингу", keys: ["action.landing_page_view", "action.omni_landing_page_view"] },
  THRUPLAY: { label: "ThruPlay", keys: ["video_thruplay.video_view"] },
  TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: { label: "Перегляди 2с", keys: ["video_continuous_2_sec.video_view"] },
  POST_ENGAGEMENT: { label: "Взаємодії", keys: ["action.post_engagement"] },
  CONVERSATIONS: { label: "Діалоги", keys: ["action.onsite_conversion.messaging_conversation_started_7d"] },
  APP_INSTALLS: { label: "Встановлення", keys: ["action.mobile_app_install", "action.omni_app_install", "action.app_install"] },
  // Daily reach cannot be summed into a period reach: no result instead of a wrong one.
  REACH: null,
  IMPRESSIONS: null
};

const DIRECTION_DEFAULTS: Record<string, ResultRule> = {
  "looqme-getbuzz": PIXEL_EVENTS.COMPLETE_REGISTRATION!,
  "looqme-hub": { label: "Ліди", keys: ["action.offsite_conversion.fb_pixel_lead", "action.onsite_conversion.lead_grouped", "action.lead"] },
  "looqme-reports": { label: "Ліди", keys: ["action.offsite_conversion.fb_pixel_lead", "action.onsite_conversion.lead_grouped", "action.lead"] },
  "looqme-think": GOALS.LINK_CLICKS!
};

export type PromotedObject = { custom_event_type?: string; custom_conversion_id?: string | number } | null | undefined;

export function metaResultRule(optimizationGoal: string | null | undefined, promoted: PromotedObject, projectSlug: string): ResultRule | null {
  if (promoted?.custom_conversion_id) {
    return { label: "Кастомна конверсія", keys: ["action.offsite_conversion.custom." + promoted.custom_conversion_id] };
  }
  const event = promoted?.custom_event_type?.toUpperCase();
  if (event && PIXEL_EVENTS[event]) return PIXEL_EVENTS[event]!;
  const goal = optimizationGoal?.toUpperCase();
  if (goal && goal in GOALS) return GOALS[goal] ?? null;
  return DIRECTION_DEFAULTS[projectSlug] ?? null;
}

/** Meta omits zero-valued action types, so a known result with no key is 0, not unknown. */
export function metaResultValue(metrics: Record<string, unknown>, rule: ResultRule | null): number | null {
  if (!rule) return null;
  for (const key of rule.keys) {
    const value = Number(metrics[key]);
    if (metrics[key] !== undefined && metrics[key] !== null && Number.isFinite(value)) return value;
  }
  return 0;
}

export function optionalNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/* ───────────── Dates (Europe/Kyiv) ───────────── */

export const HISTORY_START = "2026-11-01";

export function kyivDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function shiftDate(date: string, days: number): string {
  const value = new Date(date + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export const PRESETS: Array<{ id: string; label: string }> = [
  { id: "today", label: "Сьогодні" },
  { id: "yesterday", label: "Вчора" },
  { id: "last7", label: "Останні 7 днів" },
  { id: "last30", label: "Останні 30 днів" },
  { id: "this_month", label: "Цей місяць" },
  { id: "last_month", label: "Минулий місяць" },
  { id: "all", label: "Увесь час" },
  { id: "custom", label: "Свій період" }
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function resolvePeriod(preset: string, today: string, from?: string, to?: string): { preset: string; from: string; to: string } {
  const month = today.slice(0, 8) + "01";
  switch (preset) {
    case "today": return { preset, from: today, to: today };
    case "yesterday": { const d = shiftDate(today, -1); return { preset, from: d, to: d }; }
    case "last30": return { preset, from: shiftDate(today, -29), to: today };
    case "this_month": return { preset, from: month, to: today };
    case "last_month": { const end = shiftDate(month, -1); return { preset, from: end.slice(0, 8) + "01", to: end }; }
    case "all": return { preset, from: HISTORY_START, to: today };
    case "custom":
      if (from && to && ISO.test(from) && ISO.test(to)) return from <= to ? { preset, from, to } : { preset, from: to, to: from };
      return { preset: "last7", from: shiftDate(today, -6), to: today };
    default: return { preset: "last7", from: shiftDate(today, -6), to: today };
  }
}

/* ───────────── Pivot ───────────── */

const WEEKDAYS = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

export function normalizeName(value: string): string {
  return value.trim().replace(/\.(mp4|mov|jpe?g|png|gif|webp)$/i, "").replace(/[\s_]+/g, " ").toLocaleLowerCase("uk-UA");
}

export function dimLabel(fact: Fact, dim: Dim): string {
  switch (dim) {
    case "source": return fact.source === "meta" ? "Meta Ads" : "Google Ads";
    case "month": return fact.date.slice(0, 7);
    case "weekday": { const d = new Date(fact.date + "T00:00:00Z").getUTCDay(); return (d === 0 ? 7 : d) + " · " + WEEKDAYS[d]; }
    default: return (fact[dim] as string) || "—";
  }
}

/** Creatives with the same name on Meta and Google are the same creative. */
export function dimKey(fact: Fact, dim: Dim): string {
  return dim === "creative" ? normalizeName(dimLabel(fact, dim)) : dimLabel(fact, dim);
}

export type Node = {
  id: string;
  label: string;
  depth: number;
  dim: Dim | null;
  image: string | null;
  sources: Set<Channel>;
  count: number;
  spendUah: number;
  unconverted: Map<string, number>;
  spendOriginal: Map<string, number>;
  impressions: number;
  clicks: number;
  results: number;
  resultTypes: Map<string, number>;
  views3s: number;
  videoImpressions: number;
  thruplays: number;
  children: Map<string, Node>;
};

function emptyNode(id: string, label: string, depth: number, dim: Dim | null): Node {
  return {
    id, label, depth, dim, image: null, sources: new Set(), count: 0,
    spendUah: 0, unconverted: new Map(), spendOriginal: new Map(),
    impressions: 0, clicks: 0, results: 0, resultTypes: new Map(),
    views3s: 0, videoImpressions: 0, thruplays: 0, children: new Map()
  };
}

function add(node: Node, fact: Fact): void {
  node.count += 1;
  node.sources.add(fact.source);
  if (fact.spendUah === null) node.unconverted.set(fact.currency, (node.unconverted.get(fact.currency) ?? 0) + fact.spend);
  else node.spendUah += fact.spendUah;
  node.spendOriginal.set(fact.currency, (node.spendOriginal.get(fact.currency) ?? 0) + fact.spend);
  node.impressions += fact.impressions;
  node.clicks += fact.clicks;
  if (fact.results !== null) {
    node.results += fact.results;
    node.resultTypes.set(fact.resultType, (node.resultTypes.get(fact.resultType) ?? 0) + fact.results);
  }
  if (fact.views3s !== null) { node.views3s += fact.views3s; node.videoImpressions += fact.impressions; }
  if (fact.thruplays !== null) node.thruplays += fact.thruplays;
  if (!node.image && fact.image) node.image = fact.image;
}

export function pivot(facts: Fact[], dims: Dim[]): Node {
  const root = emptyNode("t", "Всього", 0, null);
  for (const fact of facts) {
    add(root, fact);
    let parent = root;
    dims.forEach((dim, index) => {
      const key = dimKey(fact, dim);
      const id = parent.id + "." + (parent.children.size.toString(36));
      let child = parent.children.get(key);
      if (!child) {
        child = emptyNode(id, dimLabel(fact, dim), index + 1, dim);
        parent.children.set(key, child);
      }
      add(child, fact);
      parent = child;
    });
  }
  return root;
}

/** Results are only comparable when the node contains a single result type. */
export function comparableResults(node: Node): boolean {
  return Array.from(node.resultTypes.keys()).length === 1;
}

export function metricValue(node: Node, key: MetricKey): number | null {
  const money = node.unconverted.size ? null : node.spendUah;
  const ratio = (a: number | null, b: number) => (a === null || !b ? null : a / b);
  const results = comparableResults(node) ? node.results : null;
  switch (key) {
    case "spend": return node.spendUah;
    case "impressions": return node.impressions;
    case "clicks": return node.clicks;
    case "ctr": return ratio(node.clicks * 100, node.impressions);
    case "cpc": return ratio(money, node.clicks);
    case "cpm": return ratio(money === null ? null : money * 1000, node.impressions);
    case "results": return results;
    case "cr": return results === null ? null : ratio(results * 100, node.clicks);
    case "cpa": return results ? ratio(money, results) : null;
    case "views3s": return node.videoImpressions ? node.views3s : null;
    case "hookRate": return ratio(node.videoImpressions ? node.views3s * 100 : null, node.videoImpressions);
    case "thruplays": return node.videoImpressions ? node.thruplays : null;
    case "holdRate": return ratio(node.views3s ? node.thruplays * 100 : null, node.views3s);
  }
}

export function sortedChildren(node: Node, sort: MetricKey | "name", order: "asc" | "desc", explicitSort = true): Node[] {
  const dir = order === "asc" ? 1 : -1;
  const children = Array.from(node.children.values());
  const dim = children[0]?.dim;
  // Days and months read newest-first unless the user clicked a column.
  if (!explicitSort && (dim === "date" || dim === "month")) {
    return children.sort((a, b) => b.label.localeCompare(a.label));
  }
  if (sort === "name") {
    return children.sort((a, b) => dir * a.label.localeCompare(b.label, "uk-UA", { numeric: true }));
  }
  return children.sort((a, b) => {
    const x = metricValue(a, sort), y = metricValue(b, sort);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return dir * (x - y);
  });
}

/* ───────────── Formatting ───────────── */

const nf = (digits: number) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const NF0 = nf(0), NF2 = nf(2);

export function formatMetric(node: Node, key: MetricKey): string {
  const value = metricValue(node, key);
  if (key === "spend") {
    const parts = [NF2.format(node.spendUah) + " ₴"];
    for (const [currency, amount] of node.unconverted) parts.push(NF2.format(amount) + " " + currency);
    return node.spendUah === 0 && node.unconverted.size ? parts.slice(1).join(" + ") : parts.join(" + ");
  }
  if (value === null) return "—";
  switch (key) {
    case "impressions": case "clicks": case "views3s": case "thruplays": return NF0.format(value);
    case "results": return Number.isInteger(value) ? NF0.format(value) : NF2.format(value);
    case "ctr": case "cr": case "hookRate": case "holdRate": return NF2.format(value) + "%";
    default: return NF2.format(value) + " ₴";
  }
}

export function resultBreakdown(node: Node): string {
  return Array.from(node.resultTypes.entries()).map(([type, value]) => type + ": " + NF2.format(value)).join(" · ");
}

export function videoFormat(source: Channel, campaign: string, creative: string, googleType?: string | null): string {
  const name = (campaign + " " + creative).toLocaleLowerCase("uk-UA");
  if (source === "meta") return /reels|рілс/.test(name) ? "Reels" : /stor(y|ies)|сторіс/.test(name) ? "Stories" : "Meta (інше)";
  if (/shorts|шортс/.test(name)) return "YouTube Shorts";
  if (googleType && /VIDEO/.test(googleType)) return "YouTube відео";
  if (googleType && /SEARCH/.test(googleType)) return "Пошук";
  return googleType ? googleType.replaceAll("_", " ").toLowerCase() : "Google (інше)";
}
