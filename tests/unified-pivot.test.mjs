import assert from "node:assert/strict";
import test from "node:test";
import { pivotAdPerformance } from "../packages/reporting/src/pivot.ts";

const meta = {
  factKey: "m-ad1-2026-11-30",
  projectId: "getbuzz",
  source: "meta",
  grain: "ad_day",
  date: "2026-11-30",
  currency: "USD",
  dimensions: { account: "112735379517842", campaign: "DO | GETBUZZ", ad: "m-ad1", creative: "C1" },
  metrics: { spend: 40, impressions: 1000, clicks: 100, conversions: 10 },
  resultDefinitionId: "verified_registration"
};
const google = {
  factKey: "g-ad1-2026-11-30",
  projectId: "getbuzz",
  source: "google_ads",
  grain: "ad_day",
  date: "2026-11-30",
  currency: "USD",
  dimensions: { account: "google-customer", campaign: "DO | GETBUZZ", ad: "g-ad1", creative: "C2" },
  metrics: { spend: 60, impressions: 3000, clicks: 60, conversions: 6 },
  resultDefinitionId: "verified_registration"
};
const keyword = {
  ...google,
  factKey: "g-keyword1-2026-11-30",
  grain: "keyword_day",
  dimensions: { ...google.dimensions, keyword: "monitoring brand" }
};
const searchTerm = {
  ...google,
  factKey: "g-search-term1-2026-11-30",
  grain: "search_term_day",
  dimensions: { ...google.dimensions, searchTerm: "brand monitoring service" }
};

test("cross-platform ad/day totals are source-aware and weighted", () => {
  const result = pivotAdPerformance([meta, google, keyword, searchTerm], {
    projectId: "getbuzz",
    grain: "ad_day",
    dimensions: ["source"],
    resultDefinitionId: "verified_registration"
  });
  assert.equal(result.total.metrics.spend, 100);
  assert.equal(result.total.metrics.impressions, 4000);
  assert.equal(result.total.metrics.clicks, 160);
  assert.equal(result.total.metrics.ctr, 4);
  assert.equal(result.total.metrics.cpc, 0.625);
  assert.equal(result.total.metrics.conversions, 16);
  assert.equal(result.total.metrics.cpa, 6.25);
  assert.deepEqual(result.rows.map(row => row.values[0]).sort(), ["google_ads", "meta"]);
});

test("keyword and actual search-term performance never double-count ad spend", () => {
  const facts = [meta, google, keyword, searchTerm];
  assert.equal(pivotAdPerformance(facts, { projectId: "getbuzz", grain: "ad_day", dimensions: [] }).total.metrics.spend, 100);
  assert.equal(pivotAdPerformance(facts, { projectId: "getbuzz", grain: "keyword_day", dimensions: ["keyword"] }).total.metrics.spend, 60);
  assert.equal(pivotAdPerformance(facts, { projectId: "getbuzz", grain: "search_term_day", dimensions: ["searchTerm"] }).total.metrics.spend, 60);
});

test("only verified mapped conversion events can be combined", () => {
  const result = pivotAdPerformance([meta, { ...google, resultDefinitionId: "video_view" }], {
    projectId: "getbuzz", grain: "ad_day", dimensions: [],
    resultDefinitionId: "verified_registration"
  });
  assert.equal(result.total.metrics.spend, 100);
  assert.equal(result.total.metrics.conversions, null);
  assert.equal(result.total.metrics.cpa, null);
  const bySource = pivotAdPerformance([meta, { ...google, resultDefinitionId: "video_view" }], {
    projectId: "getbuzz", grain: "ad_day", dimensions: ["source"],
    resultDefinitionId: "verified_registration"
  });
  const metaOnly = bySource.rows.find(row => row.values[0] === "meta");
  assert.equal(metaOnly.metrics.conversions, 10);
  assert.equal(metaOnly.metrics.cpa, 4);
  const unlabelled = pivotAdPerformance([meta, google], {
    projectId: "getbuzz", grain: "ad_day", dimensions: []
  });
  assert.equal(unlabelled.total.metrics.conversions, null);
});

test("different projects are isolated even when the ad account is shared", () => {
  const result = pivotAdPerformance([meta, { ...meta, projectId: "reports", factKey: "m-reports" }], {
    projectId: "getbuzz", grain: "ad_day", dimensions: ["campaign"]
  });
  assert.equal(result.total.metrics.spend, 40);
});

test("the pivot rejects incompatible dimensions, currencies, and duplicate facts", () => {
  assert.throws(() => pivotAdPerformance([meta], {
    projectId: "getbuzz", grain: "ad_day", dimensions: ["keyword"]
  }), /invalid for grain/);
  assert.throws(() => pivotAdPerformance([meta, { ...google, currency: "EUR" }], {
    projectId: "getbuzz", grain: "ad_day", dimensions: []
  }), /mixed currencies/);
  assert.throws(() => pivotAdPerformance([meta, meta], {
    projectId: "getbuzz", grain: "ad_day", dimensions: []
  }), /Duplicate ad fact/);
});

test("Meta and Google video views cannot be added as the same metric", () => {
  const result = pivotAdPerformance([
    { ...meta, metrics: { ...meta.metrics, videoViews: 100 } },
    { ...google, metrics: { ...google.metrics, videoViews: 200 } }
  ], { projectId: "getbuzz", grain: "ad_day", dimensions: ["source"] });
  assert.equal(result.total.metrics.videoViews, null);
  assert.equal(result.rows.find(row => row.values[0] === "meta").metrics.videoViews, 100);
  assert.equal(result.rows.find(row => row.values[0] === "google_ads").metrics.videoViews, 200);
});
