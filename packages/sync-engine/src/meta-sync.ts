import { and, eq, gte, inArray, lte, notInArray } from "drizzle-orm";
import { belongsToLooqmeDirection, classifyLooqmeCampaign, isLooqmeDirection, normalizeCreativeName } from "@zvedeno/classification";
import {
  adAccounts,
  adMediaAssets,
  archiveCreativeImages,
  ads,
  adSets,
  campaigns,
  createDatabase,
  dailyInsights,
  mediaAssets,
  metaConnections,
  projectAdAccounts,
  projects,
  reportRecipes,
  syncErrors,
  syncRuns
} from "@zvedeno/database";
import { MetaApiError, MetaClient } from "@zvedeno/meta-api";
import { decryptSecret } from "@zvedeno/shared";

type MetaCampaign = {
  id: string;
  name: string;
  objective?: string;
  status?: string;
  effective_status?: string;
  updated_time?: string;
  [key: string]: unknown;
};

type MetaAdSet = {
  id: string;
  name: string;
  campaign_id: string;
  optimization_goal?: string;
  status?: string;
  effective_status?: string;
  updated_time?: string;
  [key: string]: unknown;
};

type MetaCreative = {
  id?: string;
  thumbnail_url?: string;
  image_url?: string;
  image_hash?: string;
  video_id?: string;
  object_story_spec?: Record<string, unknown>;
  asset_feed_spec?: Record<string, unknown>;
  [key: string]: unknown;
};

type MetaAd = {
  id: string;
  name: string;
  campaign_id: string;
  adset_id: string;
  status?: string;
  effective_status?: string;
  creative?: MetaCreative;
  updated_time?: string;
  [key: string]: unknown;
};

type ActionValue = {
  action_type?: string;
  value?: string | number;
};

type MetaInsight = {
  date_start: string;
  date_stop?: string;
  account_id?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  frequency?: string;
  clicks?: string;
  inline_link_clicks?: string;
  cpc?: string;
  cpm?: string;
  ctr?: string;
  actions?: ActionValue[];
  action_values?: ActionValue[];
  cost_per_action_type?: ActionValue[];
  video_play_actions?: ActionValue[];
  video_thruplay_watched_actions?: ActionValue[];
  video_p25_watched_actions?: ActionValue[];
  video_p50_watched_actions?: ActionValue[];
  video_p75_watched_actions?: ActionValue[];
  video_p95_watched_actions?: ActionValue[];
  video_p100_watched_actions?: ActionValue[];
  [key: string]: unknown;
};

type RecipeConfig = {
  startDate?: string;
  lookbackDays?: number | undefined;
  includeCreatives?: boolean;
  metrics?: string[];
  looqmeDirection?: string;
};

type SyncWarning = {
  stage: string;
  attemptedFields: string;
  error: string;
  status?: number;
  payload?: unknown;
};

export type MetaSyncOptions = {
  projectId?: string;
  /** Several projects in one call share every Meta API response (one fetch per account). */
  projectIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  fullBackfill?: boolean;
  /** Overrides the recipe/env lookback for incremental runs (hourly refresh only needs recent days). */
  lookbackDays?: number | undefined;
  /** Epoch ms; pairs not started by then are left for the next call (serverless time limit). */
  deadline?: number | undefined;
};

export type MetaSyncSummary = {
  projects: number;
  accounts: number;
  insights: number;
  errors: number;
  /** Project/account pairs left unsynced because the deadline passed. */
  skipped?: number;
};

// thumbnail_url defaults to 64×64; ask Meta for a large one (falls back if rejected).
const HIRES_AD_FIELDS =
  "id,name,campaign_id,adset_id,status,effective_status,updated_time,creative.thumbnail_width(720).thumbnail_height(720){id,thumbnail_url,image_url,image_hash,video_id,object_story_spec,asset_feed_spec,effective_object_story_id,instagram_permalink_url}";
const ENRICHED_AD_FIELDS =
  "id,name,campaign_id,adset_id,status,effective_status,updated_time,creative{id,thumbnail_url,image_url,video_id,object_story_spec,asset_feed_spec,effective_object_story_id,instagram_permalink_url}";
const BASIC_AD_FIELDS =
  "id,name,campaign_id,adset_id,status,effective_status,updated_time,creative{id}";
const MINIMAL_AD_FIELDS =
  "id,name,campaign_id,adset_id,status,effective_status,updated_time";

const FULL_INSIGHT_FIELDS = [
  "date_start",
  "date_stop",
  "account_id",
  "account_name",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "social_spend",
  "impressions",
  "reach",
  "frequency",
  "clicks",
  "unique_clicks",
  "inline_link_clicks",
  "unique_inline_link_clicks",
  "outbound_clicks",
  "unique_outbound_clicks",
  "cpc",
  "cpm",
  "cpp",
  "cost_per_unique_click",
  "ctr",
  "actions",
  "action_values",
  "cost_per_action_type",
  "website_purchase_roas",
  "purchase_roas",
  "video_play_actions",
  "video_thruplay_watched_actions",
  "video_avg_time_watched_actions",
  "video_continuous_2_sec_watched_actions",
  "video_30_sec_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
  "quality_ranking",
  "engagement_rate_ranking",
  "conversion_rate_ranking"
].join(",");

// Standard events such as StartTrial / Subscribe / Contact come only in
// "conversions"; "results" is Ads Manager's own Results column (e.g. Instagram
// profile visits). Tried first; if Meta rejects a field the next set is used.
/**
 * What the reports actually read. Daily ad-level insights with every field
 * (rankings, per-percentile video, unique counts, cost_per_* that we derive
 * ourselves) took Meta 3–4 minutes for one week of a 600-ad account, which
 * does not fit a 300 s function. Results/conversions/values stay.
 */
const LEAN_INSIGHT_FIELDS = [
  "date_start", "date_stop", "account_id", "account_name", "campaign_id", "campaign_name",
  "adset_id", "adset_name", "ad_id", "ad_name", "spend", "impressions", "clicks", "inline_link_clicks",
  "actions", "action_values", "video_play_actions", "video_thruplay_watched_actions"
].join(",");
const RESULTS_INSIGHT_FIELDS = LEAN_INSIGHT_FIELDS + ",conversions,conversion_values,results";
const CONVERSIONS_INSIGHT_FIELDS = LEAN_INSIGHT_FIELDS + ",conversions,conversion_values";

const VALUE_INSIGHT_FIELDS = [
  "date_start",
  "date_stop",
  "account_id",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "reach",
  "frequency",
  "clicks",
  "inline_link_clicks",
  "cpc",
  "cpm",
  "ctr",
  "actions",
  "action_values",
  "cost_per_action_type",
  "website_purchase_roas",
  "purchase_roas"
].join(",");

const ACTION_VALUE_INSIGHT_FIELDS = [
  "date_start",
  "date_stop",
  "account_id",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "reach",
  "frequency",
  "clicks",
  "inline_link_clicks",
  "cpc",
  "cpm",
  "ctr",
  "actions",
  "action_values",
  "cost_per_action_type"
].join(",");

const CORE_INSIGHT_FIELDS = [
  "date_start",
  "date_stop",
  "account_id",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "reach",
  "frequency",
  "clicks",
  "inline_link_clicks",
  "cpc",
  "cpm",
  "ctr",
  "actions"
].join(",");

function isoDate(value = new Date()): string {
  return value.toISOString().slice(0, 10);
}

/** Ad accounts report in Europe/Kyiv; UTC "today" lags two hours behind after midnight. */
function kyivToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function daysBefore(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return isoDate(value);
}

function laterDate(a: string, b: string): string {
  return a > b ? a : b;
}

function accountPath(externalAccountId: string): string {
  return externalAccountId.startsWith("act_") ? externalAccountId : `act_${externalAccountId}`;
}

function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const ARRAY_METRIC_PREFIXES: Record<string, string> = {
  actions: "action",
  conversions: "conversion",
  conversion_values: "conversion_value",
  action_values: "action_value",
  cost_per_action_type: "cost_per_action",
  website_purchase_roas: "website_purchase_roas",
  purchase_roas: "purchase_roas",
  outbound_clicks: "outbound_clicks",
  unique_outbound_clicks: "unique_outbound_clicks",
  video_play_actions: "video_play",
  video_thruplay_watched_actions: "video_thruplay",
  video_avg_time_watched_actions: "video_avg_time",
  video_continuous_2_sec_watched_actions: "video_continuous_2_sec",
  video_30_sec_watched_actions: "video_30_sec",
  video_p25_watched_actions: "video_25",
  video_p50_watched_actions: "video_50",
  video_p75_watched_actions: "video_75",
  video_p95_watched_actions: "video_95",
  video_p100_watched_actions: "video_100"
};

const NON_METRIC_FIELDS = new Set([
  "date_start",
  "date_stop",
  "account_id",
  "account_name",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name"
]);

function addArrayMetric(
  target: Record<string, string | number | null>,
  key: string,
  values: unknown
): void {
  if (!Array.isArray(values)) return;
  const prefix = ARRAY_METRIC_PREFIXES[key] ?? key;
  for (const item of values) {
    if (!item || typeof item !== "object") continue;
    // results: [{ indicator: "actions:onsite_conversion.ig_profile_visit", values: [{ value }] }]
    const indicator = (item as { indicator?: unknown }).indicator;
    if (key === "results" && typeof indicator === "string") {
      const first = (item as { values?: Array<{ value?: unknown }> }).values?.[0]?.value;
      const value = numberValue(first);
      if (value !== null) target[`result.${indicator.replace(/^actions:/, "")}`] = value;
      continue;
    }
    const actionType = String((item as { action_type?: unknown }).action_type ?? "total");
    const value = numberValue((item as { value?: unknown }).value);
    target[`${prefix}.${actionType}`] = value;
  }
}

/** instagram_profile_follow may come as a number, a numeric string or an action list. */
function followCount(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === "string") return numberValue(raw) ?? 0;
  if (Array.isArray(raw)) return raw.reduce((sum: number, item) => sum + (numberValue((item as { value?: unknown })?.value as string) ?? 0), 0);
  return 0;
}

function withFollows(metrics: Record<string, string | number | null>, follows: number | undefined) {
  if (follows) metrics["ig.follows"] = follows;
  return metrics;
}

function insightMetrics(insight: MetaInsight): Record<string, string | number | null> {
  const metrics: Record<string, string | number | null> = {};

  for (const [key, raw] of Object.entries(insight)) {
    if (NON_METRIC_FIELDS.has(key) || raw === undefined) continue;
    if (Array.isArray(raw)) {
      addArrayMetric(metrics, key, raw);
      continue;
    }
    if (raw === null) {
      metrics[key] = null;
      continue;
    }
    if (typeof raw === "number") {
      metrics[key] = Number.isFinite(raw) ? raw : null;
      continue;
    }
    if (typeof raw === "string") {
      const parsed = numberValue(raw);
      metrics[key] = parsed === null ? raw : parsed;
      continue;
    }
    if (typeof raw === "boolean") {
      metrics[key] = raw ? 1 : 0;
    }
  }

  return metrics;
}

function inferAssetType(creative: MetaCreative | undefined): "image" | "video" | "carousel" | "unknown" {
  if (!creative) return "unknown";
  if (creative.video_id) return "video";
  if (creative.asset_feed_spec) return "carousel";
  if (creative.image_url || creative.thumbnail_url) return "image";
  return "unknown";
}

type CreativeOriginals = { images: Map<string, string>; videos: Map<string, string> };
const NO_ORIGINALS: CreativeOriginals = { images: new Map(), videos: new Map() };

function creativeRefs(creative: MetaCreative | undefined): { hashes: string[]; videos: string[] } {
  if (!creative) return { hashes: [], videos: [] };
  const spec = (creative.object_story_spec ?? {}) as { link_data?: { image_hash?: string }; video_data?: { image_hash?: string; video_id?: string } };
  const feed = (creative.asset_feed_spec ?? {}) as { images?: Array<{ hash?: string }>; videos?: Array<{ video_id?: string; thumbnail_hash?: string }> };
  const hashes = [creative.image_hash, spec.link_data?.image_hash, spec.video_data?.image_hash,
    ...(feed.images ?? []).map((image) => image.hash), ...(feed.videos ?? []).map((video) => video.thumbnail_hash)];
  const videos = [creative.video_id, spec.video_data?.video_id, ...(feed.videos ?? []).map((video) => video.video_id)];
  return { hashes: hashes.filter((x): x is string => !!x), videos: videos.filter((x): x is string => !!x) };
}

/**
 * Original files behind creatives: /adimages gives the uploaded image by hash,
 * video nodes give their largest thumbnail. Both are optional enrichments.
 */
async function loadCreativeOriginals(client: MetaClient, account: string, ads: MetaAd[], warnings: SyncWarning[]): Promise<CreativeOriginals> {
  const out: CreativeOriginals = { images: new Map(), videos: new Map() };
  const hashes = new Set<string>(), videos = new Set<string>();
  for (const ad of ads) { const refs = creativeRefs(ad.creative); refs.hashes.forEach((h) => hashes.add(h)); refs.videos.forEach((v) => videos.add(v)); }
  const hashList = Array.from(hashes), videoList = Array.from(videos);
  try {
    for (let i = 0; i < hashList.length; i += 50) {
      const page = await client.get<{ data?: Array<{ hash?: string; url?: string }> }>(`${account}/adimages`, {
        hashes: JSON.stringify(hashList.slice(i, i + 50)), fields: "hash,url", limit: "50"
      });
      for (const image of page.data ?? []) if (image.hash && image.url) out.images.set(image.hash, image.url);
    }
  } catch (error) {
    warnings.push({ stage: "adimages", attemptedFields: "hash,url", error: errorMessage(error) });
  }
  try {
    for (let i = 0; i < videoList.length; i += 50) {
      const page = await client.get<Record<string, { picture?: string; thumbnails?: { data?: Array<{ uri?: string; width?: number; height?: number; is_preferred?: boolean }> } }>>("", {
        ids: videoList.slice(i, i + 50).join(","), fields: "picture,thumbnails{uri,width,height,is_preferred}"
      });
      for (const [id, video] of Object.entries(page)) {
        const thumbs = (video.thumbnails?.data ?? []).filter((t) => t.uri);
        const best = thumbs.find((t) => t.is_preferred) ?? thumbs.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
        const url = best?.uri ?? video.picture;
        if (url) out.videos.set(id, url);
      }
    }
  } catch (error) {
    warnings.push({ stage: "video_thumbnails", attemptedFields: "picture,thumbnails", error: errorMessage(error) });
  }
  return out;
}

/** Full-size source first: original upload, video cover, link picture; the 64px thumbnail is the last resort. */
function bestCreativeImage(creative: MetaCreative | undefined, originals: CreativeOriginals = NO_ORIGINALS): string | undefined {
  if (!creative) return undefined;
  const refs = creativeRefs(creative);
  const original = refs.hashes.map((hash) => originals.images.get(hash)).find(Boolean)
    ?? refs.videos.map((id) => originals.videos.get(id)).find(Boolean);
  if (original) return original;
  const spec = (creative.object_story_spec ?? {}) as {
    video_data?: { image_url?: string };
    link_data?: { picture?: string; image_url?: string };
    photo_data?: { url?: string };
  };
  return creative.image_url
    ?? spec.video_data?.image_url
    ?? spec.link_data?.image_url
    ?? spec.link_data?.picture
    ?? spec.photo_data?.url
    ?? creative.thumbnail_url;
}

function extractVideoId(creative: MetaCreative | undefined): string | undefined {
  if (creative?.video_id) return creative.video_id;
  const spec = creative?.object_story_spec;
  if (!spec || typeof spec !== "object") return undefined;
  const videoData = (spec as { video_data?: { video_id?: string } }).video_data;
  return videoData?.video_id;
}

function isFieldFallbackError(error: unknown): boolean {
  return error instanceof MetaApiError && error.status === 400;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof MetaApiError) {
    return {
      name: error.name,
      status: error.status,
      payload: error.payload
    };
  }
  return {
    name: error instanceof Error ? error.name : "UnknownError"
  };
}

type FetchCache = Map<string, Promise<unknown[]>>;

/** Collects every page once per account/path/params and memoises it for the whole sync call. */
function collectWithFieldFallback<T>(
  cache: FetchCache,
  client: MetaClient,
  path: string,
  params: Record<string, string>,
  fieldCandidates: string[],
  stage: string,
  warnings: SyncWarning[]
): Promise<T[]> {
  const key = JSON.stringify([path, params, fieldCandidates]);
  let pending = cache.get(key) as Promise<T[]> | undefined;
  if (!pending) {
    pending = (async () => {
      const items: T[] = [];
      await forEachWithFieldFallback<T>(client, path, params, fieldCandidates, stage, warnings, async (item) => {
        items.push(item);
      });
      return items;
    })();
    pending.catch(() => cache.delete(key));
    cache.set(key, pending as Promise<unknown[]>);
  }
  return pending;
}

async function forEachWithFieldFallback<T>(
  client: MetaClient,
  path: string,
  params: Record<string, string>,
  fieldCandidates: string[],
  stage: string,
  warnings: SyncWarning[],
  onItem: (item: T) => Promise<void>
): Promise<number> {
  let lastError: unknown;

  for (let index = 0; index < fieldCandidates.length; index += 1) {
    const fields = fieldCandidates[index]!;
    let count = 0;

    try {
      for await (const item of client.paginate<T>(path, { ...params, fields })) {
        await onItem(item);
        count += 1;
      }
      return count;
    } catch (error) {
      lastError = error;
      const hasFallback = index < fieldCandidates.length - 1;
      if (!hasFallback || !isFieldFallbackError(error)) throw error;

      warnings.push({
        stage,
        attemptedFields: fields,
        error: errorMessage(error),
        ...(error instanceof MetaApiError
          ? { status: error.status, payload: error.payload }
          : {})
      });
      console.warn(`Meta ${stage} fields rejected; retrying with a safer field set`, {
        path,
        fields,
        error: errorMessage(error)
      });
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Meta ${stage} sync failed`);
}

async function loadRecipeConfig(
  db: ReturnType<typeof createDatabase>["db"],
  projectId: string
): Promise<RecipeConfig> {
  const [recipe] = await db
    .select({ config: reportRecipes.config })
    .from(reportRecipes)
    .where(and(eq(reportRecipes.projectId, projectId), eq(reportRecipes.enabled, true)))
    .limit(1);
  return (recipe?.config ?? {}) as RecipeConfig;
}

export async function syncMetaData(options: MetaSyncOptions = {}): Promise<MetaSyncSummary> {
  const { db, pool } = createDatabase();
  const summary: MetaSyncSummary = { projects: 0, accounts: 0, insights: 0, errors: 0 };

  try {
    const pairsQuery = db
      .select({
        workspaceId: projects.workspaceId,
        projectId: projects.id,
        projectName: projects.name,
        accountId: adAccounts.id,
        externalAccountId: adAccounts.externalAccountId,
        accountName: adAccounts.name,
        encryptedAccessToken: metaConnections.encryptedAccessToken
      })
      .from(projectAdAccounts)
      .innerJoin(projects, eq(projectAdAccounts.projectId, projects.id))
      .innerJoin(adAccounts, eq(projectAdAccounts.adAccountId, adAccounts.id))
      .innerJoin(metaConnections, eq(adAccounts.metaConnectionId, metaConnections.id));

    const projectFilter = options.projectIds?.length
      ? inArray(projects.id, options.projectIds)
      : options.projectId ? eq(projects.id, options.projectId) : undefined;
    const pairs = await pairsQuery.where(projectFilter
      ? and(projectFilter, eq(projects.archived, false))
      : eq(projects.archived, false));

    if (options.projectIds?.length) {
      const order = new Map(options.projectIds.map((id, index) => [id, index]));
      pairs.sort((a, b) => (order.get(a.projectId) ?? 0) - (order.get(b.projectId) ?? 0));
    }
    summary.projects = new Set(pairs.map((pair) => pair.projectId)).size;
    summary.accounts = pairs.length;
    const fetchCache: FetchCache = new Map();

    for (const pair of pairs) {
      if (options.deadline && Date.now() > options.deadline) {
        summary.skipped = (summary.skipped ?? 0) + 1;
        continue;
      }
      const now = new Date();
      const warnings: SyncWarning[] = [];

      // Manual button + scheduled run must not import the same project concurrently.
      const [active] = await db
        .select({ id: syncRuns.id })
        .from(syncRuns)
        .where(and(
          eq(syncRuns.projectId, pair.projectId),
          eq(syncRuns.adAccountId, pair.accountId),
          eq(syncRuns.jobType, "meta_sync"),
          eq(syncRuns.status, "running"),
          gte(syncRuns.startedAt, new Date(now.getTime() - 10 * 60 * 1000))
        ))
        .limit(1);
      if (active) {
        console.warn("Meta sync already running; skipped", pair.projectId);
        continue;
      }

      const [run] = await db
        .insert(syncRuns)
        .values({
          workspaceId: pair.workspaceId,
          projectId: pair.projectId,
          adAccountId: pair.accountId,
          jobType: "meta_sync",
          status: "running",
          startedAt: now,
          metadata: { account: pair.externalAccountId }
        })
        .returning({ id: syncRuns.id });

      if (!run) {
        summary.errors += 1;
        console.error("Could not create Meta sync run", pair.externalAccountId);
        continue;
      }

      try {
        const started = Date.now();
        const timings: Record<string, number> = {};
        const mark = (label: string) => { timings[label] = Math.round((Date.now() - started) / 100) / 10; };
        const config = await loadRecipeConfig(db, pair.projectId);
        const direction = isLooqmeDirection(config.looqmeDirection) ? config.looqmeDirection : null;
        const today = options.dateTo ?? kyivToday();
        const configuredStart = options.dateFrom ?? config.startDate ?? daysBefore(today, 90);
        const lookbackDays = Math.max(1, Number(options.lookbackDays ?? config.lookbackDays ?? process.env.SYNC_LOOKBACK_DAYS ?? 28));
        const [previousSuccess] = await db
          .select({ id: syncRuns.id })
          .from(syncRuns)
          .where(and(
            eq(syncRuns.projectId, pair.projectId),
            eq(syncRuns.adAccountId, pair.accountId),
            eq(syncRuns.jobType, "meta_sync"),
            eq(syncRuns.status, "succeeded")
          ))
          .limit(1);
        // A newly imported direction must backfill its entire configured history,
        // even if it was added more than 35 days after its reporting start date.
        const dateFrom = options.fullBackfill || !previousSuccess
          ? configuredStart
          : laterDate(configuredStart, daysBefore(today, lookbackDays));

        const client = new MetaClient({
          accessToken: decryptSecret(pair.encryptedAccessToken),
          apiVersion: process.env.META_GRAPH_API_VERSION ?? "v23.0"
        });
        const account = accountPath(pair.externalAccountId);
        const belongs = (campaignName: string | undefined) =>
          !direction || belongsToLooqmeDirection(campaignName ?? "", direction);

        const campaignMap = new Map<string, string>();
        const saveCampaign = async (campaign: MetaCampaign) => {
          const [saved] = await db
            .insert(campaigns)
            .values({
              workspaceId: pair.workspaceId,
              adAccountId: pair.accountId,
              projectId: pair.projectId,
              externalCampaignId: campaign.id,
              name: campaign.name,
              objective: campaign.objective,
              status: campaign.status,
              effectiveStatus: campaign.effective_status,
              raw: campaign
            })
            .onConflictDoUpdate({
              target: [campaigns.adAccountId, campaigns.externalCampaignId],
              set: {
                // Campaign identities are shared by four project-scoped reports.
                // Do NOT reassign this global campaign record on every sync.
                // Direction isolation is on dailyInsights.projectId.
                name: campaign.name,
                ...(campaign.objective ? {
                  objective: campaign.objective,
                  status: campaign.status,
                  effectiveStatus: campaign.effective_status,
                  raw: campaign
                } : {}),
                updatedAt: now
              }
            })
            .returning({ id: campaigns.id });
          if (!saved) throw new Error(`Failed to save Meta campaign ${campaign.id}`);
          campaignMap.set(campaign.id, saved.id);
          return saved.id;
        };

        const campaignList = await collectWithFieldFallback<MetaCampaign>(
          fetchCache, client, `${account}/campaigns`, { limit: "500" },
          ["id,name,objective,status,effective_status,updated_time"], "campaigns", warnings
        );
        for (const campaign of campaignList) {
          // Several LOOQME directions share one ad account. Only persist campaigns
          // belonging to this reporting project to avoid duplicated Meta spend.
          if (!belongs(campaign.name)) continue;
          await saveCampaign(campaign);
        }

        const adSetMap = new Map<string, string>();
        const saveAdSet = async (adSet: MetaAdSet, campaignId: string) => {
          const [saved] = await db
            .insert(adSets)
            .values({
              workspaceId: pair.workspaceId,
              adAccountId: pair.accountId,
              campaignId,
              externalAdSetId: adSet.id,
              name: adSet.name,
              optimizationGoal: adSet.optimization_goal,
              status: adSet.effective_status ?? adSet.status,
              raw: adSet
            })
            .onConflictDoUpdate({
              target: [adSets.adAccountId, adSets.externalAdSetId],
              set: {
                campaignId,
                name: adSet.name,
                ...(adSet.optimization_goal ? {
                  optimizationGoal: adSet.optimization_goal,
                  status: adSet.effective_status ?? adSet.status,
                  raw: adSet
                } : {}),
                updatedAt: now
              }
            })
            .returning({ id: adSets.id });
          if (!saved) throw new Error(`Failed to save Meta ad set ${adSet.id}`);
          adSetMap.set(adSet.id, saved.id);
          return saved.id;
        };

        // promoted_object tells which conversion Ads Manager counts as "Results".
        const adSetList = await collectWithFieldFallback<MetaAdSet>(
          fetchCache, client, `${account}/adsets`, { limit: "500" },
          [
            "id,name,campaign_id,optimization_goal,promoted_object,status,effective_status,updated_time",
            "id,name,campaign_id,optimization_goal,status,effective_status,updated_time"
          ],
          "adsets", warnings
        );
        for (const adSet of adSetList) {
          const campaignId = campaignMap.get(adSet.campaign_id);
          if (!campaignId) continue;
          await saveAdSet(adSet, campaignId);
        }

        let originals: CreativeOriginals = NO_ORIGINALS;
        const adMap = new Map<string, { adId: string; assetId: string }>();
        const assetByName = new Map<string, string>();
        const previews = new Map<string, string>();
        const saveAd = async (ad: MetaAd, campaignId: string, adSetId: string) => {
          const normalizedName = normalizeCreativeName(ad.name);
          const [savedAd] = await db
            .insert(ads)
            .values({
              workspaceId: pair.workspaceId,
              adAccountId: pair.accountId,
              campaignId,
              adSetId,
              externalAdId: ad.id,
              externalCreativeId: ad.creative?.id,
              name: ad.name,
              normalizedCreativeName: normalizedName,
              status: ad.effective_status ?? ad.status,
              raw: ad
            })
            .onConflictDoUpdate({
              target: [ads.adAccountId, ads.externalAdId],
              set: {
                campaignId,
                adSetId,
                name: ad.name,
                normalizedCreativeName: normalizedName,
                ...(ad.creative ? {
                  externalCreativeId: ad.creative.id,
                  status: ad.effective_status ?? ad.status,
                  raw: ad
                } : {}),
                updatedAt: now
              }
            })
            .returning({ id: ads.id });
          if (!savedAd) throw new Error(`Failed to save Meta ad ${ad.id}`);

          const thumbnail = bestCreativeImage(ad.creative, originals);
          const [asset] = await db
            .insert(mediaAssets)
            .values({
              workspaceId: pair.workspaceId,
              projectId: pair.projectId,
              canonicalName: ad.name,
              normalizedName,
              type: inferAssetType(ad.creative),
              externalVideoId: extractVideoId(ad.creative),
              thumbnailUrl: thumbnail,
              firstSeenAt: now,
              lastSeenAt: now
            })
            .onConflictDoUpdate({
              target: [mediaAssets.projectId, mediaAssets.normalizedName],
              set: {
                canonicalName: ad.name,
                // Stubs built from Insights have no creative: keep the last known preview.
                ...(ad.creative ? {
                  type: inferAssetType(ad.creative),
                  externalVideoId: extractVideoId(ad.creative),
                  ...(thumbnail ? { thumbnailUrl: thumbnail } : {})
                } : {}),
                lastSeenAt: now,
                updatedAt: now
              }
            })
            .returning({ id: mediaAssets.id });
          if (!asset) throw new Error(`Failed to save media asset for ad ${ad.id}`);

          await db
            .insert(adMediaAssets)
            .values({ adId: savedAd.id, mediaAssetId: asset.id })
            .onConflictDoNothing();

          const entry = { adId: savedAd.id, assetId: asset.id };
          adMap.set(ad.id, entry);
          assetByName.set(normalizedName, asset.id);
          if (thumbnail) previews.set(asset.id, thumbnail);
          return entry;
        };

        mark("campaigns_adsets");
        const adList = await collectWithFieldFallback<MetaAd>(
          fetchCache, client, `${account}/ads`, { limit: "500" },
          [HIRES_AD_FIELDS, ENRICHED_AD_FIELDS, BASIC_AD_FIELDS, MINIMAL_AD_FIELDS], "ads", warnings
        );
        mark("ads_fetch");
        originals = await loadCreativeOriginals(client, account, adList, warnings);
        for (const ad of adList) {
          const campaignId = campaignMap.get(ad.campaign_id);
          const adSetId = adSetMap.get(ad.adset_id);
          if (!campaignId || !adSetId) continue;
          await saveAd(ad, campaignId, adSetId);
        }
        mark("ads_saved");
        const adsReceived = adList.length;

        const insightsList = await collectWithFieldFallback<MetaInsight>(
          fetchCache, client, `${account}/insights`,
          {
            level: "ad",
            time_increment: "1",
            // Same attribution as Ads Manager: each ad set's own setting
            // (e.g. 7-day click, 1-day click for THINK) instead of the API
            // default that also adds 1-day view-through conversions.
            use_unified_attribution_setting: "true",
            time_range: JSON.stringify({ since: dateFrom, until: today }),
            limit: "500"
          },
          [RESULTS_INSIGHT_FIELDS, CONVERSIONS_INSIGHT_FIELDS, FULL_INSIGHT_FIELDS, VALUE_INSIGHT_FIELDS, ACTION_VALUE_INSIGHT_FIELDS, CORE_INSIGHT_FIELDS],
          "insights", warnings
        );

        mark("insights_fetch");
        // Instagram follows attributed to ads (Ads Manager "Читачі в Instagram"):
        // a separate request, so an account or API version without the field
        // never costs the main insights.
        const followsByAdDay = new Map<string, number>();
        try {
          const follows = await collectWithFieldFallback<Record<string, unknown>>(
            fetchCache, client, `${account}/insights`,
            { level: "ad", time_increment: "1", time_range: JSON.stringify({ since: dateFrom, until: today }), limit: "500" },
            ["ad_id,date_start,instagram_profile_follow"], "ig_follows", warnings
          );
          for (const row of follows) {
            const value = followCount(row.instagram_profile_follow);
            if (value && typeof row.ad_id === "string" && typeof row.date_start === "string") {
              followsByAdDay.set(row.ad_id + ":" + row.date_start, value);
            }
          }
        } catch (error) {
          warnings.push({ stage: "ig_follows", attemptedFields: "instagram_profile_follow", error: errorMessage(error) });
        }
        mark("ig_follows");
        const keptFactKeys: string[] = [];
        const unclassified = new Map<string, number>();
        let received = 0;
        for (const insight of insightsList) {
          if (!insight.ad_id || !insight.date_start) continue;
          if (direction && !classifyLooqmeCampaign(insight.campaign_name ?? "")) {
            const name = insight.campaign_name || insight.campaign_id || "—";
            unclassified.set(name, (unclassified.get(name) ?? 0) + (numberValue(insight.spend) ?? 0));
          }
          // Classify by the campaign name inside the Insights row itself. The
          // /campaigns and /ads lists omit ARCHIVED/DELETED objects, which used
          // to drop their historical spend silently.
          if (!belongs(insight.campaign_name)) continue;

          let campaignId = insight.campaign_id ? campaignMap.get(insight.campaign_id) : undefined;
          if (!campaignId && insight.campaign_id) {
            campaignId = await saveCampaign({ id: insight.campaign_id, name: insight.campaign_name ?? insight.campaign_id });
          }
          let adSetId = insight.adset_id ? adSetMap.get(insight.adset_id) : undefined;
          if (!adSetId && insight.adset_id && campaignId) {
            adSetId = await saveAdSet({ id: insight.adset_id, name: insight.adset_name ?? insight.adset_id, campaign_id: insight.campaign_id ?? "" }, campaignId);
          }
          let localAd = adMap.get(insight.ad_id);
          if (!localAd && campaignId && adSetId) {
            localAd = await saveAd({
              id: insight.ad_id,
              name: insight.ad_name ?? insight.ad_id,
              campaign_id: insight.campaign_id ?? "",
              adset_id: insight.adset_id ?? ""
            }, campaignId, adSetId);
          }
          if (direction && (!campaignId || !adSetId || !localAd)) continue;

          const factKey = [
            pair.projectId,
            pair.accountId,
            insight.date_start,
            insight.ad_id,
            "none",
            "default"
          ].join(":");
          keptFactKeys.push(factKey);
          received += 1;

          await db
            .insert(dailyInsights)
            .values({
              workspaceId: pair.workspaceId,
              projectId: pair.projectId,
              adAccountId: pair.accountId,
              campaignId,
              adSetId,
              adId: localAd?.adId,
              mediaAssetId: localAd?.assetId,
              insightDate: insight.date_start,
              factKey,
              entityLevel: "ad",
              entityExternalId: insight.ad_id,
              metrics: withFollows(insightMetrics(insight), followsByAdDay.get(insight.ad_id + ":" + insight.date_start)),
              sourceUpdatedAt: now
            })
            .onConflictDoUpdate({
              target: [dailyInsights.workspaceId, dailyInsights.factKey],
              set: {
                campaignId,
                adSetId,
                adId: localAd?.adId,
                mediaAssetId: localAd?.assetId,
                metrics: withFollows(insightMetrics(insight), followsByAdDay.get(insight.ad_id + ":" + insight.date_start)),
                sourceUpdatedAt: now,
                updatedAt: now
              }
            });
        }

        mark("insights_saved");
        // Archived ads are missing from the default /ads list, so their previews
        // were never refreshed. One optional read; failures never fail the sync.
        try {
          const archived = await collectWithFieldFallback<MetaAd>(
            fetchCache, client, `${account}/ads`,
            { limit: "500", filtering: JSON.stringify([{ field: "effective_status", operator: "IN", value: ["ARCHIVED"] }]) },
            [HIRES_AD_FIELDS, ENRICHED_AD_FIELDS], "archived_ads", warnings
          );
          const missing = archived.filter((ad) => {
            const assetId = assetByName.get(normalizeCreativeName(ad.name));
            return assetId && !previews.has(assetId);
          });
          const archivedOriginals = await loadCreativeOriginals(client, account, missing, warnings);
          for (const ad of missing) {
            const assetId = assetByName.get(normalizeCreativeName(ad.name));
            const url = bestCreativeImage(ad.creative, archivedOriginals);
            if (!assetId || !url || previews.has(assetId)) continue;
            previews.set(assetId, url);
            await db.update(mediaAssets).set({ thumbnailUrl: url, updatedAt: now }).where(eq(mediaAssets.id, assetId));
          }
        } catch (error) {
          warnings.push({ stage: "archived_ads", attemptedFields: "creative", error: errorMessage(error) });
        }
        // Archived and deleted ads are not in the /ads list, so their creative (and the
        // link to the post) was never stored. Read it by ad id once; optional.
        try {
          const lacking = await pool.query<{ external_ad_id: string }>(
            `SELECT DISTINCT a.external_ad_id FROM ads a JOIN daily_insights d ON d.ad_id = a.id
             WHERE a.ad_account_id = $1 AND d.project_id = $2 AND a.raw->'creative'->>'id' IS NULL LIMIT 200`,
            [pair.accountId, pair.projectId]
          );
          const ids = lacking.rows.map((row) => row.external_ad_id).filter((id) => /^\d+$/.test(id));
          for (let i = 0; i < ids.length; i += 50) {
            const page = await client.get<Record<string, { creative?: MetaCreative }>>("", {
              ids: ids.slice(i, i + 50).join(","), fields: "creative{id,effective_object_story_id,instagram_permalink_url}"
            });
            for (const [externalAdId, ad] of Object.entries(page)) {
              if (!ad?.creative?.id) continue;
              await pool.query(
                `UPDATE ads SET raw = raw || jsonb_build_object('creative', $3::jsonb), updated_at = now()
                 WHERE ad_account_id = $1 AND external_ad_id = $2 AND raw->'creative'->>'id' IS NULL`,
                [pair.accountId, externalAdId, JSON.stringify(ad.creative)]
              );
            }
          }
        } catch (error) {
          warnings.push({ stage: "ad_creatives_by_id", attemptedFields: "creative", error: errorMessage(error) });
        }
        // Names of custom conversions, so reports can show "Читач статті" instead of an id.
        const customConversions: Record<string, string> = {};
        try {
          const list = await collectWithFieldFallback<{ id: string; name?: string }>(
            fetchCache, client, `${account}/customconversions`, { limit: "500" }, ["id,name,custom_event_type"], "customconversions", warnings
          );
          for (const item of list) if (item.id && item.name) customConversions[item.id] = item.name;
        } catch (error) {
          warnings.push({ stage: "customconversions", attemptedFields: "id,name", error: errorMessage(error) });
        }
        mark("archived_and_custom");
        const archivedPreviews = await archiveCreativeImages(
          pool, pair.workspaceId, Array.from(previews, ([assetId, url]) => ({ assetId, url }))
        );

        // The whole window [dateFrom, today] was re-read successfully. Facts in it
        // that Meta no longer returns for this project (campaign renamed into
        // another direction, ad removed, data revised) are stale and would be
        // double-counted, so they are removed for this project/account only.
        const staleFilter = and(
          eq(dailyInsights.projectId, pair.projectId),
          eq(dailyInsights.adAccountId, pair.accountId),
          eq(dailyInsights.entityLevel, "ad"),
          gte(dailyInsights.insightDate, dateFrom),
          lte(dailyInsights.insightDate, today)
        );
        const removed = await db
          .delete(dailyInsights)
          .where(keptFactKeys.length ? and(staleFilter, notInArray(dailyInsights.factKey, keptFactKeys)) : staleFilter)
          .returning({ id: dailyInsights.id });

        mark("images_and_cleanup");
        console.info("Meta sync timing", { projectId: pair.projectId, account: pair.externalAccountId, dateFrom, ads: adList.length, insights: insightsList.length, timings });
        const unclassifiedList = Array.from(unclassified.entries())
          .map(([campaign, spend]) => ({ campaign, spend: Math.round(spend * 100) / 100 }))
          .sort((a, b) => b.spend - a.spend);
        summary.insights += received;
        await db
          .update(adAccounts)
          .set({ lastSuccessfulSyncAt: now, status: "active", updatedAt: now })
          .where(eq(adAccounts.id, pair.accountId));
        await db
          .update(syncRuns)
          .set({
            status: "succeeded",
            finishedAt: new Date(),
            rowsReceived: received,
            rowsUpdated: received,
            metadata: {
              dateFrom,
              dateTo: today,
              account: pair.externalAccountId,
              adsReceived,
              staleRemoved: removed.length,
              previews: archivedPreviews,
              customConversions,
              unclassified: unclassifiedList,
              timings,
              warnings
            }
          })
          .where(eq(syncRuns.id, run.id));
      } catch (error) {
        summary.errors += 1;
        const message = errorMessage(error);
        const details = {
          account: pair.externalAccountId,
          projectId: pair.projectId,
          ...errorDetails(error),
          warnings
        };
        console.error("Meta sync failed", { message, ...details });
        await db.insert(syncErrors).values({
          syncRunId: run.id,
          message,
          retryable:
            (error instanceof MetaApiError &&
              (error.status === 408 || error.status === 429 || error.status >= 500)) ||
            /429|timeout|temporar/i.test(message),
          details
        });
        await db
          .update(syncRuns)
          .set({
            status: "failed",
            finishedAt: new Date(),
            metadata: {
              account: pair.externalAccountId,
              warnings,
              error: message
            }
          })
          .where(eq(syncRuns.id, run.id));
      }
    }

    return summary;
  } finally {
    await pool.end();
  }
}
