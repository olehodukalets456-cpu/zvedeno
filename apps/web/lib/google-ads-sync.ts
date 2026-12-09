import { createHash } from "node:crypto";
import { createDatabase, ensureGoogleAdsTables } from "@zvedeno/database";
import { decryptSecret } from "@zvedeno/shared";
import { classifyLooqmeCampaign, LOOQME_PROJECTS } from "@zvedeno/classification";

type FieldMap = Record<string, unknown>;
type GoogleRow = {
  campaign?: { id?: string; name?: string; advertisingChannelType?: string; status?: string; primaryStatus?: string };
  adGroup?: { id?: string; name?: string; status?: string };
  adGroupAd?: { status?: string; policySummary?: { approvalStatus?: string }; ad?: {
    id?: string; name?: string; type?: string;
    videoAd?: { video?: { asset?: string } };
    videoResponsiveAd?: { videos?: Array<{ asset?: string }> };
    responsiveSearchAd?: { headlines?: Array<{ text?: string }> };
  } };
  asset?: { resourceName?: string; youtubeVideoAsset?: { youtubeVideoId?: string } };
  segments?: { date?: string; conversionActionName?: string };
  adGroupCriterion?: { criterionId?: string; keyword?: { text?: string; matchType?: string } };
  searchTermView?: { searchTerm?: string };
  metrics?: { costMicros?: string; clicks?: string; impressions?: string; conversions?: string; allConversions?: string; conversionsValue?: string; videoViews?: string };
  customer?: { currencyCode?: string };
};
type Batch = { results?: GoogleRow[] };
type Grain = "campaign_day" | "ad_day" | "keyword_day" | "search_term_day";
type AdExtras = Map<string, { headline?: string; mediaUrl?: string }>;
type Stored = {
  projectId: string; customerId: string; grain: Grain; factKey: string; reportDate: string;
  campaignId: string; campaignName: string; adGroupId: string | null; adGroupName: string | null;
  adId: string | null; adName: string | null; creativeName: string | null;
  keywordText: string | null; searchTerm: string | null; format: string | null; mediaUrl: string | null;
  currency: string; spend: number; impressions: number; clicks: number;
  conversions: number | null; conversionValue: number | null; videoViews: number | null; raw: FieldMap;
};

const API_VERSION = process.env.GOOGLE_ADS_API_VERSION ?? "v26";
const CUSTOMER_ID = (process.env.GOOGLE_ADS_CUSTOMER_ID ?? "8116290737").replace(/\D/g, "");

function number(value: unknown): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

function secretFreeError(status: number, payload: string) {
  // Error details should never contain OAuth tokens.
  const error = payload.includes("CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION")
    ? "Google Ads API Explorer access is not approved for production yet"
    : payload.includes("AUTHORIZATION_ERROR") ? "Google Ads authorization error; check Explorer access and account user permissions"
    : payload.includes("INVALID_ARGUMENT") ? "Unsupported Google Ads report fields (GAQL)"
    : "Google Ads API request failed";
  return new Error(error + " (HTTP " + status + ")");
}

async function exchangeToken(refreshToken: string): Promise<string> {
  const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Google Cloud OAuth credentials missing");
  const result = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: refreshToken,
      client_id: id, client_secret: secret
    })
  });
  if (!result.ok) throw new Error("Google OAuth refresh failed; reconnect your account");
  const json = await result.json() as { access_token?: string };
  if (!json.access_token) throw new Error("Google OAuth refresh returned no access token");
  return json.access_token;
}

async function searchStream(accessToken: string, customerId: string, query: string): Promise<GoogleRow[]> {
  const response = await fetch(`https://googleads.googleapis.com/${API_VERSION}/customers/${customerId}/googleAds:searchStream`, {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + accessToken,
      "Content-Type": "application/json",
      ...(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ? {
        "login-customer-id": process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/\D/g, "")
      } : {})
    },
    body: JSON.stringify({ query }),
    cache: "no-store"
  });
  if (!response.ok) throw secretFreeError(response.status, await response.text());
  const batches = await response.json() as Batch[];
  if (!Array.isArray(batches)) throw new Error("Unexpected Google Ads reporting response");
  return batches.flatMap(batch => batch.results ?? []);
}

function kyivToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Same identity for a metrics row and its per-conversion-action rows. */
function factIdentity(row: GoogleRow, grain: Grain): string | null {
  const campaignId = row.campaign?.id ? String(row.campaign.id) : "";
  const date = row.segments?.date;
  if (!campaignId || !date) return null;
  const adGroupId = row.adGroup?.id ? String(row.adGroup.id) : "";
  const adId = row.adGroupAd?.ad?.id ? String(row.adGroupAd.ad.id) : "";
  const entity = grain === "campaign_day" ? campaignId
    : grain === "ad_day" ? adId
    : grain === "keyword_day" ? String(row.adGroupCriterion?.criterionId ?? "")
    : row.searchTermView?.searchTerm ?? "";
  if (!entity) return null;
  return [CUSTOMER_ID,grain,date,campaignId,adGroupId,entity].join("|");
}

type ConversionsByAction = Map<string, Record<string, number>>;

function classify(row: GoogleRow, projects: Map<string,string>, grain: Grain, currency: string, extras: AdExtras, byAction?: ConversionsByAction): Stored | null {
  const campaignId = String(row.campaign?.id ?? "");
  const campaignName = row.campaign?.name ?? "";
  const direction = classifyLooqmeCampaign(campaignName);
  const projectId = direction && projects.get(direction);
  const date = row.segments?.date;
  if (!projectId || !campaignId || !date) return null;
  const adGroupId = row.adGroup?.id ? String(row.adGroup.id) : null;
  const ad = row.adGroupAd?.ad;
  const adId = ad?.id ? String(ad.id) : null;
  const keywordText = row.adGroupCriterion?.keyword?.text ?? null;
  const term = row.searchTermView?.searchTerm ?? null;
  const extra = adId ? extras.get(adId) : undefined;
  // Search ads have no name; unnamed ads must not collapse into one "RESPONSIVE_SEARCH_AD" row.
  const name = grain === "ad_day"
    ? (ad?.name || extra?.headline || [ad?.type || "Google Ad", adId ? "#" + adId : ""].join(" ").trim())
    : null;
  const entity = grain === "campaign_day" ? campaignId
    : grain === "ad_day" ? (adId || "")
    : grain === "keyword_day" ? String(row.adGroupCriterion?.criterionId ?? "")
    : term || "";
  if (!entity) return null;
  const identity = [CUSTOMER_ID,grain,date,campaignId,adGroupId || "",entity].join("|");
  const factKey = createHash("sha256").update(identity).digest("hex");
  const m=row.metrics ?? {};
  return {
    projectId,customerId:CUSTOMER_ID,grain,factKey,reportDate:date,
    campaignId,campaignName,adGroupId,adGroupName:row.adGroup?.name ?? null,
    adId,adName:name,creativeName:name,keywordText,searchTerm:term,
    format:ad?.type ?? row.campaign?.advertisingChannelType ?? null,
    mediaUrl:extra?.mediaUrl ?? null,currency,spend:number(m.costMicros)/1e6,
    impressions:number(m.impressions),clicks:number(m.clicks),
    conversions:m.conversions !== undefined ? number(m.conversions) : null,
    conversionValue:m.conversionsValue !== undefined ? number(m.conversionsValue) : null,
    videoViews:m.videoViews !== undefined ? number(m.videoViews) : null,
    // conv: conversions split by conversion action (trial, registration, lead…).
    raw:{...(row as unknown as FieldMap), conv: byAction?.get(identity) ?? {}} as unknown as FieldMap
  };
}

async function persistRows(pool:ReturnType<typeof createDatabase>["pool"], workspaceId:string, rows:Stored[]) {
  const chunkSize=100;
  for(let i=0;i<rows.length;i+=chunkSize) {
    const chunk=rows.slice(i,i+chunkSize);
    await pool.query(`
       INSERT INTO google_ads_daily_facts (
          workspace_id,project_id,customer_id,grain,fact_key,report_date,
          campaign_id,campaign_name,ad_group_id,ad_group_name,ad_id,ad_name,
          creative_name,keyword_text,search_term,format,media_url,currency,
          spend,impressions,clicks,conversions,conversion_value,video_views,raw)
       SELECT $1::uuid,
          item.project_id::uuid,item.customer_id,item.grain,item.fact_key,item.report_date::date,
          item.campaign_id,item.campaign_name,item.ad_group_id,item.ad_group_name,
          item.ad_id,item.ad_name,item.creative_name,item.keyword_text,item.search_term,item.format,
          item.media_url,item.currency,item.spend::numeric,item.impressions::bigint,
          item.clicks::bigint,item.conversions::numeric,item.conversion_value::numeric,
          item.video_views::bigint,item.raw
       FROM jsonb_to_recordset($2::jsonb) AS item(
          project_id text,customer_id text,grain text,fact_key text,report_date text,
          campaign_id text,campaign_name text,ad_group_id text,ad_group_name text,
          ad_id text,ad_name text,creative_name text,keyword_text text,search_term text,
          format text,media_url text,currency text,spend numeric,impressions bigint,
          clicks bigint,conversions numeric,conversion_value numeric,video_views bigint,raw jsonb)
       ON CONFLICT(workspace_id,customer_id,grain,fact_key) DO UPDATE SET
          project_id=EXCLUDED.project_id,campaign_name=EXCLUDED.campaign_name,
          ad_group_name=EXCLUDED.ad_group_name,ad_name=EXCLUDED.ad_name,
          creative_name=EXCLUDED.creative_name,keyword_text=EXCLUDED.keyword_text,
          search_term=EXCLUDED.search_term,format=EXCLUDED.format,media_url=EXCLUDED.media_url,
          currency=EXCLUDED.currency,spend=EXCLUDED.spend,impressions=EXCLUDED.impressions,
          clicks=EXCLUDED.clicks,conversions=EXCLUDED.conversions,
          conversion_value=EXCLUDED.conversion_value,video_views=EXCLUDED.video_views,
          raw=EXCLUDED.raw,updated_at=now()`,
       [workspaceId,JSON.stringify(chunk.map(x=>({
         project_id:x.projectId,customer_id:x.customerId,grain:x.grain,fact_key:x.factKey,
         report_date:x.reportDate,campaign_id:x.campaignId,campaign_name:x.campaignName,
         ad_group_id:x.adGroupId,ad_group_name:x.adGroupName,ad_id:x.adId,ad_name:x.adName,
         creative_name:x.creativeName,keyword_text:x.keywordText,search_term:x.searchTerm,
         format:x.format,media_url:x.mediaUrl,currency:x.currency,spend:x.spend,
         impressions:x.impressions,clicks:x.clicks,conversions:x.conversions,
         conversion_value:x.conversionValue,video_views:x.videoViews,raw:x.raw
       })))]
    );
  }
}

/**
 * Optional enrichment (headline names for search ads, YouTube previews for video
 * ads). Every query is isolated: if Google rejects one, the core import still runs.
 */
async function loadAdExtras(accessToken:string, time:string): Promise<AdExtras> {
  const extras:AdExtras=new Map();
  const safe=async(query:string)=>{
    try { return await searchStream(accessToken,CUSTOMER_ID,query); }
    catch(error) { console.warn("Optional Google Ads query skipped",error instanceof Error?error.message:"unknown"); return []; }
  };
  const put=(adId:string|undefined,patch:{headline?:string;mediaUrl?:string})=>{
    if(!adId)return;
    extras.set(String(adId),{...extras.get(String(adId)),...patch});
  };
  for(const row of await safe(`SELECT ad_group_ad.ad.id,ad_group_ad.ad.responsive_search_ad.headlines,metrics.impressions FROM ad_group_ad WHERE ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ${time}`)) {
    const headline=row.adGroupAd?.ad?.responsiveSearchAd?.headlines?.find(h=>h.text)?.text;
    if(headline)put(row.adGroupAd?.ad?.id,{headline});
  }
  const youtube=new Map<string,string>();
  for(const row of await safe("SELECT asset.resource_name,asset.youtube_video_asset.youtube_video_id FROM asset WHERE asset.type = 'YOUTUBE_VIDEO'")) {
    const id=row.asset?.youtubeVideoAsset?.youtubeVideoId;
    if(row.asset?.resourceName&&id)youtube.set(row.asset.resourceName,id);
  }
  if(youtube.size) {
    const thumb=(asset?:string)=>{const id=asset?youtube.get(asset):undefined;return id?"https://i.ytimg.com/vi/"+id+"/hqdefault.jpg":undefined;};
    for(const row of await safe(`SELECT ad_group_ad.ad.id,ad_group_ad.ad.video_responsive_ad.videos,metrics.impressions FROM ad_group_ad WHERE ad_group_ad.ad.type = 'VIDEO_RESPONSIVE_AD' AND ${time}`)) {
      const url=row.adGroupAd?.ad?.videoResponsiveAd?.videos?.map(v=>thumb(v.asset)).find(Boolean);
      if(url)put(row.adGroupAd?.ad?.id,{mediaUrl:url});
    }
    for(const row of await safe(`SELECT ad_group_ad.ad.id,ad_group_ad.ad.video_ad.video.asset,metrics.impressions FROM ad_group_ad WHERE ad_group_ad.ad.type = 'VIDEO_AD' AND ${time}`)) {
      const url=thumb(row.adGroupAd?.ad?.videoAd?.video?.asset);
      if(url)put(row.adGroupAd?.ad?.id,{mediaUrl:url});
    }
  }
  return extras;
}

export async function syncGoogleAdsWorkspace(workspaceId:string) {
  const {pool}=createDatabase();
  try {
    await ensureGoogleAdsTables(pool);
    const connection = await pool.query<{customer_id:string; encrypted_refresh_token:string}>(
      "SELECT customer_id,encrypted_refresh_token FROM google_ads_auth WHERE workspace_id=$1 AND customer_id=$2 AND status IN ('active','error') LIMIT 1",
      [workspaceId,CUSTOMER_ID]
    );
    if (!connection.rows[0]) throw new Error("Google Ads account not authorized; connect Google Ads first");
    const accessToken=await exchangeToken(decryptSecret(connection.rows[0].encrypted_refresh_token));
    const projectRows=await pool.query<{id:string;slug:string}>(
      "SELECT id,slug FROM projects WHERE workspace_id=$1 AND slug = ANY($2::text[]) AND archived=false",
      [workspaceId,LOOQME_PROJECTS.map(p=>p.slug)]
    );
    const projects=new Map(LOOQME_PROJECTS.map(direction=>[
      direction.key,projectRows.rows.find(row=>row.slug===direction.slug)?.id || ""
    ]));
    if (projects.size!==4 || [...projects.values()].some(value=>!value)) {
      throw new Error("LOOQME directions are not provisioned");
    }
    const currencyRows=await searchStream(accessToken,CUSTOMER_ID,
      "SELECT customer.id,customer.currency_code FROM customer LIMIT 1");
    const currency=currencyRows[0]?.customer?.currencyCode || "USD";
    // The account launched in late 2026; backfill from Nov 1. 
    // Keep a 35-day rolling window to capture delayed conversions.
    const today=kyivToday();
    const from="2026-11-01";
    const time=`segments.date BETWEEN '${from}' AND '${today}'`;
    const q: Record<Grain,string> = {
      campaign_day:`SELECT segments.date,campaign.id,campaign.name,campaign.advertising_channel_type,
        metrics.impressions,metrics.clicks,metrics.cost_micros,metrics.conversions,
        metrics.conversions_value FROM campaign WHERE ${time}`,
      ad_day:`SELECT segments.date,campaign.id,campaign.name,ad_group.id,ad_group.name,
        ad_group_ad.ad.id,ad_group_ad.ad.name,ad_group_ad.ad.type,
        metrics.impressions,metrics.clicks,metrics.cost_micros,metrics.conversions,
        metrics.conversions_value FROM ad_group_ad WHERE ${time}`,
      keyword_day:`SELECT segments.date,campaign.id,campaign.name,ad_group.id,ad_group.name,
        ad_group_criterion.criterion_id,ad_group_criterion.keyword.text,ad_group_criterion.keyword.match_type,
        metrics.impressions,metrics.clicks,metrics.cost_micros,metrics.conversions,
        metrics.conversions_value FROM keyword_view WHERE ${time}`,
      search_term_day:`SELECT segments.date,campaign.id,campaign.name,ad_group.id,ad_group.name,
        search_term_view.search_term,metrics.impressions,metrics.clicks,metrics.cost_micros,
        metrics.conversions,metrics.conversions_value FROM search_term_view WHERE ${time}`
    };
    const counts:Record<Grain,number>={campaign_day:0,ad_day:0,keyword_day:0,search_term_day:0};
    const warnings:string[]=[];
    const extras=await loadAdExtras(accessToken,time);
    // Same views segmented by conversion action; cost metrics cannot be combined
    // with that segment, so it is a separate, optional query per grain.
    const conv: Record<Grain,string> = {
      campaign_day:`SELECT segments.date,campaign.id,segments.conversion_action_name,metrics.all_conversions FROM campaign WHERE ${time} AND metrics.all_conversions > 0`,
      ad_day:`SELECT segments.date,campaign.id,ad_group.id,ad_group_ad.ad.id,segments.conversion_action_name,metrics.all_conversions FROM ad_group_ad WHERE ${time} AND metrics.all_conversions > 0`,
      keyword_day:`SELECT segments.date,campaign.id,ad_group.id,ad_group_criterion.criterion_id,segments.conversion_action_name,metrics.all_conversions FROM keyword_view WHERE ${time} AND metrics.all_conversions > 0`,
      search_term_day:`SELECT segments.date,campaign.id,ad_group.id,search_term_view.search_term,segments.conversion_action_name,metrics.all_conversions FROM search_term_view WHERE ${time} AND metrics.all_conversions > 0`
    };
    for(const grain of ["campaign_day","ad_day","keyword_day","search_term_day"] as Grain[]) {
      try {
        const raw=await searchStream(accessToken,CUSTOMER_ID,q[grain]);
        if(grain==="campaign_day") {
          const unassigned=new Map<string,number>();
          for(const row of raw) {
            if(classifyLooqmeCampaign(row.campaign?.name ?? ""))continue;
            const name=row.campaign?.name || String(row.campaign?.id ?? "—");
            unassigned.set(name,(unassigned.get(name)??0)+number(row.metrics?.costMicros)/1e6);
          }
          const list=[...unassigned.entries()].filter(([,spend])=>spend>0).sort((a,b)=>b[1]-a[1]);
          if(list.length)warnings.push("Нерозподілені кампанії: "+list.map(([n,v])=>n+" ("+v.toFixed(2)+" "+currency+")").join(", "));
        }
        const byAction:ConversionsByAction=new Map();
        try {
          for(const row of await searchStream(accessToken,CUSTOMER_ID,conv[grain])) {
            const identity=factIdentity(row,grain), action=row.segments?.conversionActionName;
            if(!identity||!action)continue;
            const entry=byAction.get(identity)??{};
            // all_conversions includes secondary actions such as YouTube channel subscriptions.
            entry[action]=(entry[action]??0)+number(row.metrics?.allConversions);
            byAction.set(identity,entry);
          }
        } catch(error) {
          warnings.push(grain+" conversions by action: "+(error instanceof Error ? error.message : "unsupported"));
        }
        const facts=raw.map(row=>classify(row,projects,grain,currency,extras,byAction)).filter((x):x is Stored=>x!==null);
        await persistRows(pool,workspaceId,facts);
        // The full window was re-read: facts Google no longer returns are stale.
        await pool.query(
          `DELETE FROM google_ads_daily_facts
           WHERE workspace_id=$1 AND customer_id=$2 AND grain=$3
             AND report_date BETWEEN $4::date AND $5::date
             AND NOT (fact_key = ANY($6::text[]))`,
          [workspaceId,CUSTOMER_ID,grain,from,today,facts.map(f=>f.factKey)]
        );
        counts[grain]=facts.length;
      } catch(error) {
        if (grain==="campaign_day") throw error;
        warnings.push(grain+": "+(error instanceof Error ? error.message : "unsupported"));
      }
    }
    // Current delivery status of campaigns, ad groups and ads (optional; removed ones are absent).
    try {
      const statuses: Array<{ level: string; id: string; status: string; extra: string | null }> = [];
      for (const row of await searchStream(accessToken,CUSTOMER_ID,"SELECT campaign.id,campaign.status,campaign.primary_status FROM campaign WHERE campaign.status != 'REMOVED'")) {
        if(row.campaign?.id&&row.campaign.status)statuses.push({level:"campaign",id:String(row.campaign.id),status:row.campaign.status,extra:row.campaign.primaryStatus??null});
      }
      for (const row of await searchStream(accessToken,CUSTOMER_ID,"SELECT ad_group.id,ad_group.status FROM ad_group WHERE ad_group.status != 'REMOVED'")) {
        if(row.adGroup?.id&&row.adGroup.status)statuses.push({level:"ad_group",id:String(row.adGroup.id),status:row.adGroup.status,extra:null});
      }
      for (const row of await searchStream(accessToken,CUSTOMER_ID,"SELECT ad_group_ad.ad.id,ad_group_ad.status,ad_group_ad.policy_summary.approval_status FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'")) {
        const id=row.adGroupAd?.ad?.id;
        if(id&&row.adGroupAd?.status)statuses.push({level:"ad",id:String(id),status:row.adGroupAd.status,extra:row.adGroupAd.policySummary?.approvalStatus??null});
      }
      await pool.query("DELETE FROM google_ads_status WHERE workspace_id=$1 AND customer_id=$2",[workspaceId,CUSTOMER_ID]);
      if(statuses.length) await pool.query(
        `INSERT INTO google_ads_status (workspace_id,customer_id,level,entity_id,status,extra)
         SELECT $1::uuid,$2,s.level,s.id,s.status,s.extra FROM jsonb_to_recordset($3::jsonb) AS s(level text,id text,status text,extra text)
         ON CONFLICT DO NOTHING`,
        [workspaceId,CUSTOMER_ID,JSON.stringify(statuses)]
      );
    } catch(error) {
      warnings.push("statuses: "+(error instanceof Error ? error.message : "unsupported"));
    }
    await pool.query(
      "UPDATE google_ads_auth SET status='active',last_error=$3,last_sync_at=now(),updated_at=now() WHERE workspace_id=$1 AND customer_id=$2",
      [workspaceId,CUSTOMER_ID,warnings.length ? warnings.join("; ").slice(0,1500) : null]
    );
    return {counts,currency,warnings};
  } catch(error) {
    const message=error instanceof Error?error.message:"Google Ads sync failed";
    await pool.query("UPDATE google_ads_auth SET status='error',last_error=$3,updated_at=now() WHERE workspace_id=$1 AND customer_id=$2",
      [workspaceId,CUSTOMER_ID,message.slice(0,1500)]).catch(()=>{});
    throw error;
  } finally {
    await pool.end();
  }
}
