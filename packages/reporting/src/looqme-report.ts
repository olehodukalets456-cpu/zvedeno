/**
 * Pure LOOQME tracker report core (Keitaro-style): facts → grouped tree → metrics.
 * No I/O here, so every rule is unit-tested (tests/looqme-report.test.mjs).
 */

export type Channel = "meta" | "google";

export type Dim =
  | "project" | "source" | "account" | "campaign" | "adGroup" | "creative"
  | "keyword" | "searchTerm" | "date" | "month" | "weekday" | "format" | "resultType" | "status";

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
  resultType: "Тип результату",
  status: "Статус"
};

/* ───────────── Delivery status (as of the last sync) ───────────── */

export type AdStatus = "active" | "review" | "issue" | "paused" | "off";
export const STATUS_LABELS: Record<AdStatus, string> = {
  active: "Активно", review: "Перевірка", issue: "Помилка", paused: "Пауза", off: "Вимкнено"
};
const STATUS_RANK: Record<AdStatus, number> = { active: 5, review: 4, issue: 3, paused: 2, off: 1 };

/** Meta effective_status → common status. */
export function metaStatus(value: string | null | undefined): AdStatus | null {
  switch ((value ?? "").toUpperCase()) {
    case "ACTIVE": return "active";
    case "PENDING_REVIEW": case "IN_PROCESS": case "PREAPPROVED": case "PENDING_BILLING_INFO": return "review";
    case "DISAPPROVED": case "WITH_ISSUES": return "issue";
    case "PAUSED": case "CAMPAIGN_PAUSED": case "ADSET_PAUSED": return "paused";
    case "ARCHIVED": case "DELETED": return "off";
    default: return null;
  }
}

/** The least alive of several levels: an enabled ad in a paused campaign does not run. */
export function weakestStatus(...values: Array<AdStatus | null | undefined>): AdStatus | null {
  let out: AdStatus | null = null;
  for (const v of values) if (v && (!out || STATUS_RANK[v] < STATUS_RANK[out])) out = v;
  return out;
}

/** Google status (+ campaign primary status / ad approval) → common status. Unknown entity = removed. */
export function googleStatus(value: string | null | undefined, extra?: string | null): AdStatus {
  const status = (value ?? "").toUpperCase(), more = (extra ?? "").toUpperCase();
  if (status === "PAUSED") return "paused";
  if (status !== "ENABLED") return "off";
  if (more === "ENDED" || more === "REMOVED") return "off";
  if (more === "PAUSED") return "paused";
  if (more === "DISAPPROVED" || more === "NOT_ELIGIBLE") return "issue";
  if (more === "UNDER_REVIEW" || more === "PENDING") return "review";
  return "active";
}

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
  /** Current status of the fact's campaign / ad group / ad. */
  campaignStatus?: AdStatus | null;
  adGroupStatus?: AdStatus | null;
  adStatus?: AdStatus | null;
  /** Where to open the ad itself: Instagram post, Facebook post or Ads Manager (rank 3/2/1). */
  link?: string | null;
  linkRank?: number;
  /** Spend converted to UAH; null when no exchange rate could be found. */
  spendUah: number | null;
  spend: number;
  currency: string;
  impressions: number;
  clicks: number;
  results: number | null;
  resultType: string;
  /** Which events make up `results` (event id → count), e.g. { lead: 3, registration: 2 }. */
  resultParts?: Record<string, number>;
  views3s: number | null;
  thruplays: number | null;
  /** Purchase value converted to UAH (Meta "Значення, покупки"). */
  revenueUah?: number;
  /** Every conversion event of this row, keyed by event id (see EVENTS). */
  events?: Record<string, number>;
};

export type MetricKey =
  | "spend" | "impressions" | "clicks" | "ctr" | "cpc" | "cpm"
  | "results" | "cr" | "cpa" | "views3s" | "hookRate" | "thruplays" | "holdRate" | "revenue" | "profit" | "netProfit" | "roas";

export const METRICS: Array<{ key: MetricKey; label: string; hint: string }> = [
  { key: "spend", label: "Витрати", hint: "Витрати у валюті звіту (інша валюта — за курсом НБУ на дату витрати)" },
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
  { key: "holdRate", label: "Hold", hint: "ThruPlay / перегляди 3с" },
  { key: "revenue", label: "Дохід", hint: "Meta: цінність покупок на сайті (як «Значення, покупки» в Ads Manager)" },
  { key: "profit", label: "Прибуток", hint: "Дохід − витрати на рекламу Meta (без собівартості товару)" },
  { key: "netProfit", label: "Чистий прибуток", hint: "Дохід × маржа − витрати на рекламу Meta" },
  { key: "roas", label: "ROAS", hint: "Дохід / витрати Meta" }
];

/** Static metric or a dynamic event column: "ev:<eventId>" (count) / "ce:<eventId>" (cost per event). */
export type ColumnKey = MetricKey | `ev:${string}` | `ce:${string}`;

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
  "looqme-think": GOALS.LINK_CLICKS!,
  "utactic-cpa-ua": PIXEL_EVENTS.PURCHASE!,
  "utactic-cpa-en": PIXEL_EVENTS.PURCHASE!,
  "utactic-sms": GOALS.CONVERSATIONS!,
  "utactic-job": { label: "Ліди", keys: ["action.lead", "action.onsite_conversion.lead_grouped", "action.offsite_conversion.fb_pixel_lead"] }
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

/* ───────────── Conversion events (Meta + Google in one vocabulary) ───────────── */

type EventDef = {
  id: string; label: string; meta: string[]; names: RegExp;
  /** Matches Meta action keys whose exact names vary between API versions. */
  metaPattern?: RegExp;
  /** Which platform's spend a "cost per event" must use. */
  source?: Channel;
};

/**
 * Canonical events. `meta` keys are alternatives for the same event in priority
 * order (pixel / omni / total): only the first present key counts, so one
 * registration is never counted twice. `names` matches Google conversion action
 * names and Meta custom conversion names.
 */
export const EVENTS: EventDef[] = [
  // YouTube first: "YouTube channel subscriptions" must not fall into generic "Підписки".
  { id: "yt_subscribers", label: "Підписники YouTube", names: /youtube.*subscri|channel subscri|підписк.*youtube/i, meta: [], source: "google" },
  { id: "yt_followon", label: "Подальші перегляди YouTube", names: /follow-?on view|подальш.*перегляд/i, meta: [], source: "google" },
  { id: "ig_follows", label: "Підписники Instagram", names: /instagram.*follow|ig follow/i, meta: ["ig.follows"], source: "meta",
    metaPattern: /^(?:action|conversion|result)\.(?!.*follow_?on)(?:.*instagram.*follow|.*\big_?follow|onsite_conversion\.follow|follow)/ },
  { id: "ig_profile_visit", label: "Відвідування профілю IG", names: /profile visit/i, meta: [], source: "meta",
    metaPattern: /^(?:action|conversion|result)\..*profile_visit/ },
  { id: "trial", label: "Старт тріалу", names: /trial|тріал|триал/i,
    meta: ["action.offsite_conversion.fb_pixel_start_trial", "action.start_trial_website", "action.start_trial_total", "action.omni_start_trial", "action.start_trial"],
    metaPattern: /^(?:action|conversion|result)\..*start_trial/ },
  { id: "registration", label: "Реєстрації", names: /regist|sign.?up|реєстр|регистр/i,
    meta: ["action.offsite_conversion.fb_pixel_complete_registration", "action.omni_complete_registration", "action.complete_registration"] },
  { id: "lead", label: "Ліди", names: /lead|лід|лид|заявк|submit_form|form.?submit|надсилання форм/i,
    meta: ["action.lead", "action.offsite_conversion.fb_pixel_lead", "action.onsite_conversion.lead_grouped", "action.leadgen_grouped", "action.onsite_web_lead"],
    metaPattern: /^(?:action|result)\.(?:.*_)?lead(?:_grouped)?$/ },
  { id: "readers", label: "Читачі", names: /read|чит/i, meta: [] },
  { id: "view_content", label: "Перегляд контенту", names: /view.?content|перегляд/i,
    meta: ["action.offsite_conversion.fb_pixel_view_content", "action.omni_view_content", "action.view_content"] },
  { id: "landing", label: "Перегляди лендингу", names: /landing/i,
    meta: ["action.landing_page_view", "action.omni_landing_page_view"] },
  { id: "subscribe", label: "Підписки", names: /subscri|підпис|подпис/i,
    meta: ["action.subscribe_website", "action.subscribe_total", "action.offsite_conversion.fb_pixel_subscribe", "action.subscribe"] },
  { id: "contact", label: "Контакти", names: /contact|контакт/i,
    meta: ["action.contact_website", "action.contact_total", "action.offsite_conversion.fb_pixel_contact"] },
  { id: "purchase", label: "Покупки", names: /purchase|покуп|оплат/i,
    meta: ["action.offsite_conversion.fb_pixel_purchase", "action.omni_purchase", "action.purchase"],
    metaPattern: /^(?:action|result)\.(?:offsite_conversion\.fb_pixel_purchase|omni_purchase|purchase)$/ },
  { id: "messaging", label: "Діалоги", names: /message|чат|діалог/i,
    meta: ["action.onsite_conversion.messaging_conversation_started_7d"],
    metaPattern: /^(?:action|result)\.onsite_conversion\.messaging_conversation_started_7d$/ }
];

/** Purchase value keys in priority order (website purchases first, like Ads Manager). */
const REVENUE_KEYS = ["action_value.offsite_conversion.fb_pixel_purchase", "action_value.omni_purchase", "action_value.purchase"];
export function metaRevenue(metrics: Record<string, unknown>): number {
  for (const key of REVENUE_KEYS) {
    const value = optionalNumber(metrics[key]);
    if (value !== null) return value;
  }
  return 0;
}
const EVENT_BY_ID = new Map(EVENTS.map((event) => [event.id, event]));

/** Platform whose spend pays for an event (null = both). */
export function eventSource(id: string): Channel | null {
  if (id.startsWith("g:")) return "google";
  if (id.startsWith("m:") || id.startsWith("cc:")) return "meta";
  return EVENT_BY_ID.get(id)?.source ?? null;
}
const CATALOG_KEYS = new Set(EVENTS.flatMap((event) => event.meta));

function eventForName(name: string): EventDef | undefined {
  return EVENTS.find((event) => event.names.test(name));
}

function prettyActionKey(key: string): string {
  return key.replace(/^(?:action|conversion|result)\./, "").replace("offsite_conversion.fb_pixel_", "Pixel: ").replace("onsite_conversion.", "Meta: ")
    .replace(/^omni_/, "").replaceAll("_", " ");
}

/** Label for any event id, including custom conversions (cc:), Google actions (g:) and raw Meta keys (m:). */
export function eventLabel(id: string, names: Record<string, string> = {}): string {
  if (EVENT_BY_ID.has(id)) return EVENT_BY_ID.get(id)!.label;
  if (id.startsWith("cc:")) return names[id.slice(3)] ? "CC: " + names[id.slice(3)] : "Кастомна конверсія " + id.slice(3);
  if (id.startsWith("g:")) return "Google: " + id.slice(2);
  if (id.startsWith("m:")) return prettyActionKey(id.slice(2));
  return id;
}

/** All conversion events of one Meta Insights row. */
export function metaEvents(metrics: Record<string, unknown>, customConversionNames: Record<string, string> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  const consumed = new Set<string>();
  for (const event of EVENTS) {
    // An exact Ads Manager result for this event wins over every other key.
    let key = event.metaPattern
      ? Object.keys(metrics).find((candidate) => candidate.startsWith("result.") && event.metaPattern!.test(candidate) && optionalNumber(metrics[candidate]) !== null)
      : undefined;
    key ??= event.meta.find((candidate) => optionalNumber(metrics[candidate]) !== null);
    if (!key && event.metaPattern) {
      // Ads Manager's own "results" first: actions/conversions can count the
      // same event more broadly (e.g. extra attribution or pixel duplicates).
      const rank = (candidate: string) => (candidate.startsWith("result.") ? 0 : candidate.startsWith("action.") ? 1 : 2);
      key = Object.keys(metrics)
        .filter((candidate) => event.metaPattern!.test(candidate) && optionalNumber(metrics[candidate]) !== null)
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
    }
    if (event.metaPattern) for (const candidate of Object.keys(metrics)) if (event.metaPattern.test(candidate)) consumed.add(candidate);
    if (key && out[event.id] === undefined) out[event.id] = optionalNumber(metrics[key])!;
  }
  for (const [key, raw] of Object.entries(metrics)) {
    const value = optionalNumber(raw);
    if (value === null || !value) continue;
    const custom = key.match(/^action\.offsite_conversion\.custom\.(\d+)$/);
    if (custom) {
      const name = customConversionNames[custom[1]!] ?? "";
      const canonical = name ? eventForName(name) : undefined;
      // A custom conversion counts as its canonical event only when no standard
      // event is present on the row (they usually describe the same people).
      if (canonical && out[canonical.id] === undefined) out[canonical.id] = value;
      else out["cc:" + custom[1]] = (out["cc:" + custom[1]] ?? 0) + value;
      continue;
    }
    if (CATALOG_KEYS.has(key) || consumed.has(key)) continue;
    // Conversions only: post likes/saves/comments and messaging housekeeping are not results.
    if (/^(?:action\.(?:offsite_conversion\.|onsite_conversion\.(?!post_|messaging_first_reply|messaging_block|total_messaging)|omni_)|conversion\.|result\.)/.test(key)) out["m:" + key] = value;
  }
  return out;
}

/** Google conversions split by conversion action name. */
export function googleEvents(byAction: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, raw] of Object.entries(byAction ?? {})) {
    const value = optionalNumber(raw);
    if (value === null || !value) continue;
    const id = eventForName(name)?.id ?? "g:" + name;
    out[id] = (out[id] ?? 0) + value;
  }
  return out;
}

/** What "Результати" means for each LOOQME direction. */
/**
 * first: one event for the whole direction (first with data);
 * sum: several independent events added up (Instagram + YouTube subscribers);
 * perRow: the first event present on each row, so a sign-up that fires both
 * Lead and CompleteRegistration on the site is counted once.
 */
const DIRECTION_RESULTS: Record<string, { label: string; candidates: string[]; mode: "first" | "sum" | "perRow"; fallback?: string[] }> = {
  "looqme-getbuzz": { label: "Старт тріалу", candidates: ["trial"], mode: "first" },
  // THINK: new subscribers on Instagram (Meta) and YouTube (Google) together.
  "looqme-think": { label: "Підписники", candidates: ["ig_follows", "yt_subscribers"], mode: "sum",
    fallback: ["readers", "ig_profile_visit", "view_content", "landing"] },
  "looqme-hub": { label: "Ліди / реєстрації", candidates: ["lead", "registration"], mode: "perRow" },
  "looqme-reports": { label: "Ліди / реєстрації", candidates: ["lead", "registration"], mode: "perRow" },
  // UTactic
  "utactic-cpa-ua": { label: "Покупки", candidates: ["purchase"], mode: "first" },
  "utactic-cpa-en": { label: "Покупки", candidates: ["purchase"], mode: "first" },
  "utactic-sms": { label: "Діалоги", candidates: ["messaging"], mode: "first" },
  "utactic-think-ua": { label: "Відвідування профілю IG", candidates: ["ig_profile_visit"], mode: "first" },
  "utactic-think-en": { label: "Відвідування профілю IG", candidates: ["ig_profile_visit"], mode: "first" },
  "utactic-job": { label: "Ліди", candidates: ["lead"], mode: "first" }
};

/** Columns opened by default for a direction (what the client tracks there). */
export const DIRECTION_COLUMNS: Record<string, ColumnKey[]> = {
  "utactic-cpa-ua": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa", "revenue", "profit", "netProfit", "roas", "ev:messaging", "ce:messaging"],
  "utactic-cpa-en": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa", "revenue", "profit", "netProfit", "roas", "ev:messaging", "ce:messaging"],
  "utactic-sms": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa", "ev:purchase", "ce:purchase", "revenue", "profit", "netProfit", "roas"],
  "utactic-think-ua": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa", "ev:ig_follows", "ce:ig_follows", "ev:messaging", "ce:messaging"],
  "utactic-think-en": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa", "ev:ig_follows", "ce:ig_follows", "ev:messaging", "ce:messaging"],
  "utactic-job": ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa"],
  "looqme-think": ["spend", "impressions", "clicks", "ctr", "cpm", "ev:ig_follows", "ce:ig_follows", "ev:yt_subscribers", "ce:yt_subscribers", "ev:ig_profile_visit", "results", "cpa"]
};
/** Columns for several directions at once: the union of what each tracks, in a stable order. */
export function defaultColumns(slugs: string[]): ColumnKey[] | null {
  const sets = slugs.map((slug) => DIRECTION_COLUMNS[slug]).filter((cols): cols is ColumnKey[] => !!cols);
  if (!sets.length || sets.length !== slugs.length) return null;
  const out: ColumnKey[] = [];
  for (const cols of sets) for (const col of cols) if (!out.includes(col)) out.push(col);
  return out;
}

/**
 * Picks the result definition of a direction from the data itself: the first
 * candidate event that actually has conversions (or all of them for "sum").
 */
export type DirectionResult = { label: string; ids: string[]; perRow?: boolean };

/** Result count of one row under a direction's definition. */
/** Result of one row split by the event that produced it. */
export function rowResultParts(result: DirectionResult, events: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  if (result.perRow) {
    const id = result.ids.find((candidate) => (events[candidate] ?? 0) > 0);
    if (id) out[id] = events[id]!;
    return out;
  }
  for (const id of result.ids) if (events[id]) out[id] = events[id]!;
  return out;
}

/** Short names for result chips in table cells. */
const SHORT_EVENT: Record<string, string> = {
  lead: "Ліди", registration: "Реєстрації", trial: "Тріали", yt_subscribers: "Підп. YT", ig_follows: "Підп. IG",
  ig_profile_visit: "Відв. профілю", readers: "Читачі", view_content: "Перегляди", landing: "Лендинг", subscribe: "Підписки",
  contact: "Контакти", purchase: "Покупки", messaging: "Діалоги", yt_followon: "Перегл. YT"
};
export function shortEventLabel(id: string): string {
  return SHORT_EVENT[id] ?? eventLabel(id);
}

export function rowResult(result: DirectionResult, events: Record<string, number>): number {
  if (result.perRow) {
    const id = result.ids.find((candidate) => (events[candidate] ?? 0) > 0);
    return id ? events[id]! : 0;
  }
  return result.ids.reduce((sum, id) => sum + (events[id] ?? 0), 0);
}

export function directionResult(slug: string, totals: Record<string, number>): DirectionResult | null {
  const rule = DIRECTION_RESULTS[slug];
  if (!rule) return null;
  const active = rule.candidates.filter((id) => (totals[id] ?? 0) > 0);
  if (!active.length && rule.fallback) {
    const id = rule.fallback.find((candidate) => (totals[candidate] ?? 0) > 0);
    if (id) return { label: EVENT_BY_ID.get(id)!.label, ids: [id] };
  }
  if (rule.mode === "perRow") {
    const ids = active.length ? active : rule.candidates;
    return { label: ids.map((id) => EVENT_BY_ID.get(id)!.label).join(" / "), ids, perRow: true };
  }
  if (rule.mode === "sum") {
    const ids = active.length ? active : rule.candidates;
    return { label: ids.map((id) => EVENT_BY_ID.get(id)!.label).join(" + "), ids };
  }
  const id = active[0] ?? rule.candidates[0]!;
  return { label: EVENT_BY_ID.get(id)!.label, ids: [id] };
}

/* ───────────── Dates (Europe/Kyiv) ───────────── */

/** First day of data ("Увесь час"); each deployment sets its client's start. */
export let HISTORY_START = "2026-11-01";
export function setHistoryStart(date: string): void { if (/^\d{4}-\d{2}-\d{2}$/.test(date)) HISTORY_START = date; }

/** "Прибуток" counts only days from this date (null = the column stays empty). */
export let PROFIT_FROM: string | null = null;
export function setProfitFrom(date: string | null | undefined): void {
  PROFIT_FROM = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}
/** Share of revenue left after the cost of goods ("Чистий прибуток" = revenue × margin − ad spend). */
export let PROFIT_MARGIN = 0.5;
export function setProfitMargin(margin: number | null | undefined): void {
  if (typeof margin === "number" && margin > 0 && margin <= 1) PROFIT_MARGIN = margin;
}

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
    case "status": { const st = fact.adStatus ?? fact.adGroupStatus ?? fact.campaignStatus; return st ? STATUS_LABELS[st] : "—"; }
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
  link: string | null;
  linkRank: number;
  status: AdStatus | null;
  sources: Set<Channel>;
  count: number;
  spendUah: number;
  unconverted: Map<string, number>;
  spendOriginal: Map<string, number>;
  impressions: number;
  clicks: number;
  results: number;
  resultTypes: Map<string, number>;
  resultParts: Map<string, number>;
  views3s: number;
  videoImpressions: number;
  thruplays: number;
  revenueUah: number;
  /** Meta revenue and spend from PROFIT_FROM on (profit = revenue − spend). */
  profitRevenue: number;
  profitSpend: number;
  profitDays: number;
  events: Map<string, number>;
  /** UAH spend per platform, so a Meta-only event is never priced with Google spend. */
  spendBySource: Record<Channel, number>;
  children: Map<string, Node>;
};

function emptyNode(id: string, label: string, depth: number, dim: Dim | null): Node {
  return {
    id, label, depth, dim, image: null, link: null, linkRank: 0, status: null, sources: new Set(), count: 0,
    spendUah: 0, unconverted: new Map(), spendOriginal: new Map(),
    impressions: 0, clicks: 0, results: 0, resultTypes: new Map(), resultParts: new Map(),
    views3s: 0, videoImpressions: 0, thruplays: 0, revenueUah: 0, profitRevenue: 0, profitSpend: 0, profitDays: 0, events: new Map(), spendBySource: { meta: 0, google: 0 }, children: new Map()
  };
}

function add(node: Node, fact: Fact): void {
  node.count += 1;
  node.sources.add(fact.source);
  if (fact.spendUah === null) node.unconverted.set(fact.currency, (node.unconverted.get(fact.currency) ?? 0) + fact.spend);
  else { node.spendUah += fact.spendUah; node.spendBySource[fact.source] += fact.spendUah; }
  node.spendOriginal.set(fact.currency, (node.spendOriginal.get(fact.currency) ?? 0) + fact.spend);
  node.impressions += fact.impressions;
  node.clicks += fact.clicks;
  if (fact.results !== null) {
    node.results += fact.results;
    node.resultTypes.set(fact.resultType, (node.resultTypes.get(fact.resultType) ?? 0) + fact.results);
    for (const [id, value] of Object.entries(fact.resultParts ?? {})) node.resultParts.set(id, (node.resultParts.get(id) ?? 0) + value);
  }
  if (fact.views3s !== null) { node.views3s += fact.views3s; node.videoImpressions += fact.impressions; }
  if (fact.thruplays !== null) node.thruplays += fact.thruplays;
  node.revenueUah += fact.revenueUah ?? 0;
  if (PROFIT_FROM && fact.source === "meta" && fact.date >= PROFIT_FROM && fact.spendUah !== null) {
    node.profitRevenue += fact.revenueUah ?? 0;
    node.profitSpend += fact.spendUah;
    node.profitDays += 1;
  }
  for (const [id, value] of Object.entries(fact.events ?? {})) node.events.set(id, (node.events.get(id) ?? 0) + value);
  if (!node.image && fact.image) node.image = fact.image;
  if (fact.link && (fact.linkRank ?? 0) > node.linkRank) { node.link = fact.link; node.linkRank = fact.linkRank ?? 0; }
  // A campaign/group/creative is as alive as its most alive part.
  const own = node.dim === "campaign" ? fact.campaignStatus : node.dim === "adGroup" ? fact.adGroupStatus
    : node.dim === "creative" ? fact.adStatus : undefined;
  if (own && (!node.status || STATUS_RANK[own] > STATUS_RANK[node.status])) node.status = own;
}

/** Link to the ad's post: Instagram permalink, Facebook post (also unpublished ad posts), else Ads Manager. */
export function adLink(input: { instagram?: string | null; story?: string | null; account?: string | null; adId?: string | null }): { link: string | null; rank: number } {
  const ig = input.instagram?.trim();
  if (ig && /^https:\/\/(www\.)?instagram\.com\//.test(ig)) return { link: ig, rank: 3 };
  const story = input.story?.match(/^(\d+)_(\d+)$/);
  if (story) return { link: `https://www.facebook.com/${story[1]}/posts/${story[2]}`, rank: 2 };
  const account = input.account?.replace(/^act_/, "");
  if (account && input.adId && /^\d+$/.test(account) && /^\d+$/.test(input.adId)) {
    return { link: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${account}&selected_ad_ids=${input.adId}`, rank: 1 };
  }
  return { link: null, rank: 0 };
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

export function metricValue(node: Node, key: ColumnKey): number | null {
  const money = node.unconverted.size ? null : node.spendUah;
  if (key.startsWith("ev:")) return node.events.get(key.slice(3)) ?? 0;
  if (key.startsWith("ce:")) {
    const id = key.slice(3), n = node.events.get(id) ?? 0, source = eventSource(id);
    const spend = money === null ? null : source ? node.spendBySource[source] : money;
    return n && spend !== null ? spend / n : null;
  }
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
    case "revenue": return node.revenueUah;
    case "roas": return money === null ? null : ratio(node.revenueUah, node.spendBySource.meta);
    case "profit": return node.profitDays ? node.profitRevenue - node.profitSpend : null;
    case "netProfit": return node.profitDays ? node.profitRevenue * PROFIT_MARGIN - node.profitSpend : null;
    default: return null;
  }
}

export function sortedChildren(node: Node, sort: ColumnKey | "name", order: "asc" | "desc", explicitSort = true): Node[] {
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

/** Flat (Keitaro) view: every leaf with its full grouping path, e.g. campaign → creative pairs. */
export function leaves(root: Node): Array<{ node: Node; path: Node[] }> {
  const out: Array<{ node: Node; path: Node[] }> = [];
  const walk = (node: Node, path: Node[]) => {
    if (!node.children.size) { if (path.length) out.push({ node, path }); return; }
    for (const child of node.children.values()) walk(child, [...path, child]);
  };
  walk(root, []);
  return out;
}

/* ───────────── Formatting ───────────── */

const nf = (digits: number) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const NF0 = nf(0), NF2 = nf(2);

/** Display currency of this deployment (LOOQME hryvnia, UTactic dollars). Amounts are converted by the caller. */
let CURRENCY = "₴";
export function setDisplayCurrency(symbol: string): void { CURRENCY = symbol; }
export function displayCurrency(): string { return CURRENCY; }

export function formatMetric(node: Node, key: ColumnKey): string {
  const value = metricValue(node, key);
  if (key === "spend") {
    const parts = [NF2.format(node.spendUah) + " " + CURRENCY];
    for (const [currency, amount] of node.unconverted) parts.push(NF2.format(amount) + " " + currency);
    return node.spendUah === 0 && node.unconverted.size ? parts.slice(1).join(" + ") : parts.join(" + ");
  }
  if (value === null) return "—";
  if (key.startsWith("ev:")) return Number.isInteger(value) ? NF0.format(value) : NF2.format(value);
  if (key.startsWith("ce:")) return NF2.format(value) + " " + CURRENCY;
  switch (key) {
    case "impressions": case "clicks": case "views3s": case "thruplays": return NF0.format(value);
    case "results": return Number.isInteger(value) ? NF0.format(value) : NF2.format(value);
    case "ctr": case "cr": case "hookRate": case "holdRate": return NF2.format(value) + "%";
    case "roas": return NF2.format(value);
    default: return NF2.format(value) + " " + CURRENCY;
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

/* ───────────── Filters (Keitaro-style "field / operator / value") ───────────── */

export type FilterField = "campaign" | "adGroup" | "creative" | "keyword" | "searchTerm" | "format" | "source" | "project" | "status";
export type FilterOp = "has" | "not" | "eq" | "neq";
export type ReportFilter = { field: FilterField; op: FilterOp; value: string };

export const FILTER_FIELDS: FilterField[] = ["campaign", "adGroup", "creative", "status", "format", "source", "project", "keyword", "searchTerm"];
export const FILTER_OPS: Array<{ id: FilterOp; label: string }> = [
  { id: "has", label: "містить" },
  { id: "not", label: "не містить" },
  { id: "eq", label: "дорівнює" },
  { id: "neq", label: "не дорівнює" }
];

/** "campaign:has:shorts" → filter; anything malformed is ignored. */
export function parseFilter(raw: string): ReportFilter | null {
  const match = raw.match(/^([a-zA-Z]+):(has|not|eq|neq):(.{1,200})$/s);
  if (!match || !(FILTER_FIELDS as string[]).includes(match[1]!)) return null;
  const value = match[3]!.trim();
  return value ? { field: match[1] as FilterField, op: match[2] as FilterOp, value } : null;
}

export function filterToParam(filter: ReportFilter): string {
  return filter.field + ":" + filter.op + ":" + filter.value;
}

export function matchesFilters(fact: Fact, filters: ReportFilter[]): boolean {
  return filters.every((filter) => {
    const actual = dimLabel(fact, filter.field).toLocaleLowerCase("uk-UA");
    const wanted = filter.value.toLocaleLowerCase("uk-UA");
    switch (filter.op) {
      case "has": return actual.includes(wanted);
      case "not": return !actual.includes(wanted);
      case "eq": return actual === wanted;
      case "neq": return actual !== wanted;
    }
  });
}

/** Days in [from, to], inclusive. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to && out.length < 400; day = shiftDate(day, 1)) out.push(day);
  return out;
}

/** "Ліди 3 · Реєстрації 2" — what the results of a node consist of. */
export function resultPartsLabel(node: Node, withCounts = false): string {
  const parts = Array.from(node.resultParts.entries()).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (parts.length === 1 && !withCounts) return shortEventLabel(parts[0]![0]);
  return parts.map(([id, v]) => shortEventLabel(id) + " " + (Number.isInteger(v) ? NF0.format(v) : NF2.format(v))).join(" · ");
}
