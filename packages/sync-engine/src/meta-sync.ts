import { and, eq } from "drizzle-orm";
import { belongsToLooqmeDirection, isLooqmeDirection, normalizeCreativeName } from "@zvedeno/classification";
import {
  adAccounts,
  adMediaAssets,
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
  lookbackDays?: number;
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
  dateFrom?: string;
  dateTo?: string;
  fullBackfill?: boolean;
};

export type MetaSyncSummary = {
  projects: number;
  accounts: number;
  insights: number;
  errors: number;
};

const ENRICHED_AD_FIELDS =
  "id,name,campaign_id,adset_id,status,effective_status,updated_time,creative{id,thumbnail_url,image_url,video_id,object_story_spec,asset_feed_spec}";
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
    const actionType = String((item as { action_type?: unknown }).action_type ?? "total");
    const value = numberValue((item as { value?: unknown }).value);
    target[`${prefix}.${actionType}`] = value;
  }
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

    const pairs = options.projectId
      ? await pairsQuery.where(and(eq(projects.id, options.projectId), eq(projects.archived, false)))
      : await pairsQuery.where(eq(projects.archived, false));

    summary.projects = new Set(pairs.map((pair) => pair.projectId)).size;
    summary.accounts = pairs.length;

    for (const pair of pairs) {
      const now = new Date();
      const warnings: SyncWarning[] = [];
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
        const config = await loadRecipeConfig(db, pair.projectId);
        const today = options.dateTo ?? isoDate();
        const configuredStart = options.dateFrom ?? config.startDate ?? daysBefore(today, 90);
        const lookbackDays = Math.max(1, Number(config.lookbackDays ?? process.env.SYNC_LOOKBACK_DAYS ?? 28));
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

        const campaignMap = new Map<string, string>();
        for await (const campaign of client.paginate<MetaCampaign>(`${account}/campaigns`, {
          fields: "id,name,objective,status,effective_status,updated_time",
          limit: "500"
        })) {
          // Several LOOQME directions share one ad account. Only persist campaigns
          // belonging to this reporting project to avoid duplicated Meta spend.
          if (isLooqmeDirection(config.looqmeDirection) &&
              !belongsToLooqmeDirection(campaign.name, config.looqmeDirection)) {
            continue;
          }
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
                // Direction isolation is on dailyInsights.projectId and the 
                // filtered campaign map built above.
                name: campaign.name,
                objective: campaign.objective,
                status: campaign.status,
                effectiveStatus: campaign.effective_status,
                raw: campaign,
                updatedAt: now
              }
            })
            .returning({ id: campaigns.id });
          if (!saved) throw new Error(`Failed to save Meta campaign ${campaign.id}`);
          campaignMap.set(campaign.id, saved.id);
        }

        const adSetMap = new Map<string, string>();
        for await (const adSet of client.paginate<MetaAdSet>(`${account}/adsets`, {
          fields: "id,name,campaign_id,optimization_goal,status,effective_status,updated_time",
          limit: "500"
        })) {
          const campaignId = campaignMap.get(adSet.campaign_id);
          if (!campaignId) continue;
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
                optimizationGoal: adSet.optimization_goal,
                status: adSet.effective_status ?? adSet.status,
                raw: adSet,
                updatedAt: now
              }
            })
            .returning({ id: adSets.id });
          if (!saved) throw new Error(`Failed to save Meta ad set ${adSet.id}`);
          adSetMap.set(adSet.id, saved.id);
        }

        const adMap = new Map<string, { adId: string; assetId: string }>();
        const adsReceived = await forEachWithFieldFallback<MetaAd>(
          client,
          `${account}/ads`,
          { limit: "500" },
          [ENRICHED_AD_FIELDS, BASIC_AD_FIELDS, MINIMAL_AD_FIELDS],
          "ads",
          warnings,
          async (ad) => {
            const campaignId = campaignMap.get(ad.campaign_id);
            const adSetId = adSetMap.get(ad.adset_id);
            if (!campaignId || !adSetId) return;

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
                  externalCreativeId: ad.creative?.id,
                  name: ad.name,
                  normalizedCreativeName: normalizedName,
                  status: ad.effective_status ?? ad.status,
                  raw: ad,
                  updatedAt: now
                }
              })
              .returning({ id: ads.id });
            if (!savedAd) throw new Error(`Failed to save Meta ad ${ad.id}`);

            const [asset] = await db
              .insert(mediaAssets)
              .values({
                workspaceId: pair.workspaceId,
                projectId: pair.projectId,
                canonicalName: ad.name,
                normalizedName,
                type: inferAssetType(ad.creative),
                externalVideoId: extractVideoId(ad.creative),
                thumbnailUrl: ad.creative?.thumbnail_url ?? ad.creative?.image_url,
                firstSeenAt: now,
                lastSeenAt: now
              })
              .onConflictDoUpdate({
                target: [mediaAssets.projectId, mediaAssets.normalizedName],
                set: {
                  canonicalName: ad.name,
                  type: inferAssetType(ad.creative),
                  externalVideoId: extractVideoId(ad.creative),
                  thumbnailUrl: ad.creative?.thumbnail_url ?? ad.creative?.image_url,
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

            adMap.set(ad.id, { adId: savedAd.id, assetId: asset.id });
          }
        );

        const received = await forEachWithFieldFallback<MetaInsight>(
          client,
          `${account}/insights`,
          {
            level: "ad",
            time_increment: "1",
            time_range: JSON.stringify({ since: dateFrom, until: today }),
            limit: "500"
          },
          [FULL_INSIGHT_FIELDS, VALUE_INSIGHT_FIELDS, ACTION_VALUE_INSIGHT_FIELDS, CORE_INSIGHT_FIELDS],
          "insights",
          warnings,
          async (insight) => {
            if (!insight.ad_id || !insight.date_start) return;
            const localAd = adMap.get(insight.ad_id);
            const campaignId = insight.campaign_id ? campaignMap.get(insight.campaign_id) : undefined;
            const adSetId = insight.adset_id ? adSetMap.get(insight.adset_id) : undefined;
            // Account-wide Insights are returned even for other LOOQME directions.
            // Never import those facts into this project and inflate its totals.
            if (isLooqmeDirection(config.looqmeDirection) &&
                (!campaignId || !adSetId || !localAd)) return;
            const factKey = [
              pair.projectId,
              pair.accountId,
              insight.date_start,
              insight.ad_id,
              "none",
              "default"
            ].join(":");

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
                metrics: insightMetrics(insight),
                sourceUpdatedAt: now
              })
              .onConflictDoUpdate({
                target: [dailyInsights.workspaceId, dailyInsights.factKey],
                set: {
                  campaignId,
                  adSetId,
                  adId: localAd?.adId,
                  mediaAssetId: localAd?.assetId,
                  metrics: insightMetrics(insight),
                  sourceUpdatedAt: now,
                  updatedAt: now
                }
              });
          }
        );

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
