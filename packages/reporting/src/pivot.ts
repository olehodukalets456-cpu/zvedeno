/**
 * Source-independent pivot core for LOOQME / Keitaro-style reporting.
 *
 * This module ONLY aggregates already-normalized canonical facts.
 * Importers must preserve the full source payload separately and choose one
 * explicit report grain before handing facts to this module. Keyword/search
 * term/asset reports are never extra copies of ad/campaign spend.
 */
export type AdSource = "meta" | "google_ads";
export type AdFactGrain =
  | "campaign_day"
  | "ad_day"
  | "keyword_day"
  | "search_term_day"
  | "asset_day";

export type AdPivotDimension =
  | "date"
  | "month"
  | "source"
  | "account"
  | "campaign"
  | "adGroup"
  | "ad"
  | "creative"
  | "keyword"
  | "searchTerm"
  | "contentFormat"
  | "episode";

export type AdPerformanceFact = {
  /** Stable source-specific ID: account + report grain + entity + day + breakdown. */
  factKey: string;
  projectId: string;
  source: AdSource;
  grain: AdFactGrain;
  date: string;
  currency: string;
  dimensions: Partial<Record<Exclude<AdPivotDimension, "date" | "month" | "source">, string>>;
  /** Normalized ADDITIVE numerators. Source-specific raw metrics live elsewhere. */
  metrics: {
    spend: number;
    impressions: number;
    clicks: number;
    videoViews?: number | null;
    conversions?: number | null;
    conversionValue?: number | null;
  };
  /**
   * A verified event definition. Google `conversions` and Meta `action.lead`
   * must not be mixed just because both platforms call them "results".
   */
  resultDefinitionId?: string | null;
};

export type AdPivotOptions = {
  projectId: string;
  grain: AdFactGrain;
  sources?: AdSource[];
  dimensions: AdPivotDimension[];
  resultDefinitionId?: string;
};

export type AdPivotMetrics = {
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  videoViews: number | null;
  conversions: number | null;
  cpa: number | null;
  conversionValue: number | null;
  roas: number | null;
};

export type AdPivotRow = {
  key: string;
  values: string[];
  facts: number;
  metrics: AdPivotMetrics;
};

export type AdPivotResult = {
  currency: string | null;
  grain: AdFactGrain;
  resultDefinitionId: string | null;
  total: AdPivotRow;
  rows: AdPivotRow[];
};

type Accumulator = {
  key: string;
  values: string[];
  facts: number;
  spend: number;
  impressions: number;
  clicks: number;
  videoViews: number;
  hasVideoViews: boolean;
  conversions: number;
  conversionValue: number;
  hasConversions: boolean;
  hasConversionValue: boolean;
  missingResultMapping: boolean;
  sources: Set<AdSource>;
};

function newAccumulator(key: string, values: string[]): Accumulator {
  return {
    key, values, facts: 0, spend: 0, impressions: 0, clicks: 0,
    videoViews: 0, hasVideoViews: false, conversions: 0,
    conversionValue: 0, hasConversions: false, hasConversionValue: false,
    missingResultMapping: false, sources: new Set<AdSource>()
  };
}

function valueFor(fact: AdPerformanceFact, dimension: AdPivotDimension): string {
  if (dimension === "date") return fact.date;
  if (dimension === "month") return fact.date.slice(0, 7);
  if (dimension === "source") return fact.source;
  return fact.dimensions[dimension] || "—";
}

function numberOrError(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`Invalid ${label} in ad performance fact`);
  return value;
}

function addFact(acc: Accumulator, fact: AdPerformanceFact, resultDefinitionId?: string): void {
  acc.facts += 1;
  acc.sources.add(fact.source);
  acc.spend += numberOrError(fact.metrics.spend, "spend");
  acc.impressions += numberOrError(fact.metrics.impressions, "impressions");
  acc.clicks += numberOrError(fact.metrics.clicks, "clicks");

  if (fact.metrics.videoViews !== null && fact.metrics.videoViews !== undefined) {
    acc.videoViews += numberOrError(fact.metrics.videoViews, "videoViews");
    acc.hasVideoViews = true;
  }

  // Never infer cross-platform event equivalence from an unlabelled count.
  if (!resultDefinitionId) return;
  if (fact.resultDefinitionId !== resultDefinitionId) {
    acc.missingResultMapping = true;
    return;
  }
  if (fact.metrics.conversions !== null && fact.metrics.conversions !== undefined) {
    acc.conversions += numberOrError(fact.metrics.conversions, "conversions");
    acc.hasConversions = true;
  }
  if (fact.metrics.conversionValue !== null && fact.metrics.conversionValue !== undefined) {
    acc.conversionValue += numberOrError(fact.metrics.conversionValue, "conversionValue");
    acc.hasConversionValue = true;
  }
}

function finalize(acc: Accumulator): AdPivotRow {
  return {
    key: acc.key,
    values: acc.values,
    facts: acc.facts,
    metrics: {
      spend: acc.spend,
      impressions: acc.impressions,
      clicks: acc.clicks,
      ctr: acc.impressions ? acc.clicks * 100 / acc.impressions : null,
      cpc: acc.clicks ? acc.spend / acc.clicks : null,
      cpm: acc.impressions ? acc.spend * 1000 / acc.impressions : null,
      videoViews: acc.hasVideoViews && acc.sources.size === 1 ? acc.videoViews : null,
      conversions: acc.hasConversions && !acc.missingResultMapping ? acc.conversions : null,
      cpa: acc.hasConversions && !acc.missingResultMapping && acc.conversions ? acc.spend / acc.conversions : null,
      conversionValue: acc.hasConversionValue && !acc.missingResultMapping ? acc.conversionValue : null,
      roas: acc.hasConversionValue && !acc.missingResultMapping && acc.spend ? acc.conversionValue / acc.spend : null
    }
  };
}

const GRAIN_DIMENSIONS: Record<AdFactGrain, readonly AdPivotDimension[]> = {
  campaign_day: ["date", "month", "source", "account", "campaign"],
  ad_day: ["date", "month", "source", "account", "campaign", "adGroup", "ad", "creative", "contentFormat", "episode"],
  keyword_day: ["date", "month", "source", "account", "campaign", "adGroup", "keyword"],
  search_term_day: ["date", "month", "source", "account", "campaign", "adGroup", "searchTerm"],
  asset_day: ["date", "month", "source", "account", "campaign", "adGroup", "creative", "contentFormat", "episode"]
};

/**
 * Explicit grain is required: otherwise Search terms + Keywords + Ads +
 * Campaigns would duplicate spend. Different currencies require an explicit FX
 * conversion BEFORE aggregation, not an implicit USD/EUR total.
 */
export function pivotAdPerformance(facts: AdPerformanceFact[], options: AdPivotOptions): AdPivotResult {
  const allowed = new Set(GRAIN_DIMENSIONS[options.grain]);
  for (const dimension of options.dimensions) {
    if (!allowed.has(dimension)) throw new Error(`Dimension ${dimension} is invalid for grain ${options.grain}`);
  }
  if (new Set(options.dimensions).size !== options.dimensions.length) {
    throw new Error("Duplicate pivot dimensions are not allowed");
  }
  const selectedSources = options.sources ? new Set(options.sources) : null;
  const groups = new Map<string, Accumulator>();
  const total = newAccumulator("total", []);
  const seen = new Set<string>();
  let currency: string | null = null;

  for (const fact of facts) {
    if (fact.projectId !== options.projectId || fact.grain !== options.grain ||
        (selectedSources && !selectedSources.has(fact.source))) continue;
    if (currency !== null && fact.currency !== currency) {
      throw new Error("Cannot aggregate mixed currencies without an explicit FX conversion");
    }
    currency = fact.currency;
    const uniqueKey = `${fact.source}\u001f${fact.factKey}`;
    if (seen.has(uniqueKey)) throw new Error(`Duplicate ad fact key: ${uniqueKey}`);
    seen.add(uniqueKey);
    const values = options.dimensions.map((dimension) => valueFor(fact, dimension));
    const key = JSON.stringify(values);
    let group = groups.get(key);
    if (!group) {
      group = newAccumulator(key, values);
      groups.set(key, group);
    }
    addFact(group, fact, options.resultDefinitionId);
    addFact(total, fact, options.resultDefinitionId);
  }

  return {
    currency,
    grain: options.grain,
    resultDefinitionId: options.resultDefinitionId || null,
    total: finalize(total),
    rows: Array.from(groups.values(), finalize)
  };
}
