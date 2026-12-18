import assert from "node:assert/strict";
import test from "node:test";
import {
  formatMetric, metaResultRule, metaResultValue, metricValue, pivot, resolvePeriod, sortedChildren, kyivDate
} from "../packages/reporting/src/looqme-report.ts";
import * as R from "../packages/reporting/src/looqme-report.ts";

const base = {
  date: "2026-11-30", source: "meta", account: "act_1", project: "GetBuzz", campaign: "GETBUZZ | reg",
  adGroup: "A", creative: "Video_01.mp4", keyword: "", searchTerm: "", format: "Reels", image: null,
  spend: 10, currency: "USD", spendUah: 415, impressions: 1000, clicks: 50,
  results: 5, resultType: "Реєстрації", views3s: 300, thruplays: 100
};

test("Meta result follows the ad set's promoted object, like Ads Manager", () => {
  const rule = metaResultRule("OFFSITE_CONVERSIONS", { custom_event_type: "COMPLETE_REGISTRATION" }, "looqme-hub");
  assert.equal(rule.label, "Реєстрації");
  assert.equal(metaResultValue({ "action.offsite_conversion.fb_pixel_complete_registration": 7 }, rule), 7);
  // Meta omits zero actions: known result type with no key means 0, not unknown.
  assert.equal(metaResultValue({}, rule), 0);
  assert.equal(metaResultRule("OFFSITE_CONVERSIONS", { custom_conversion_id: "123" }, "x").keys[0], "action.offsite_conversion.custom.123");
  assert.equal(metaResultRule("THRUPLAY", null, "looqme-think").label, "ThruPlay");
  assert.equal(metaResultRule("REACH", null, "looqme-hub"), null);
  assert.equal(metaResultRule(null, null, "looqme-getbuzz").label, "Реєстрації");
});

test("Same creative name on Meta and Google is one creative row", () => {
  const google = { ...base, source: "google", creative: "video 01", currency: "UAH", spend: 200, spendUah: 200, resultType: "Конверсії Google", results: 2 };
  const tree = pivot([base, google], ["creative"]);
  assert.equal(tree.children.size, 1);
  const node = [...tree.children.values()][0];
  assert.equal(node.spendUah, 615);
  // Different result types never add up into one number or CPA.
  assert.equal(metricValue(node, "results"), null);
  assert.equal(metricValue(node, "cpa"), null);
  assert.equal(metricValue(node, "cpc"), 615 / 100);
});

test("Unconverted currency blocks unit costs instead of faking them", () => {
  const tree = pivot([{ ...base, spendUah: null }], ["campaign"]);
  assert.equal(metricValue(tree, "cpc"), null);
  assert.match(formatMetric(tree, "spend"), /USD/);
});

test("Video rates use only video impressions", () => {
  const image = { ...base, creative: "static", views3s: null, thruplays: null, impressions: 9000 };
  const tree = pivot([base, image], []);
  assert.equal(metricValue(tree, "hookRate"), 30);
  assert.equal(metricValue(tree, "holdRate"), 100 / 3);
});

test("Periods are calendar days in Kyiv", () => {
  assert.deepEqual(resolvePeriod("last7", "2026-12-02"), { preset: "last7", from: "2026-11-26", to: "2026-12-02" });
  assert.deepEqual(resolvePeriod("last_month", "2026-12-02"), { preset: "last_month", from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(resolvePeriod("custom", "2026-12-02", "2026-11-20", "2026-11-10"), { preset: "custom", from: "2026-11-10", to: "2026-11-20" });
  assert.equal(kyivDate(new Date("2026-12-01T22:30:00Z")), "2026-12-02");
});

test("Days sort newest first by default, by metric when clicked", () => {
  const tree = pivot([base, { ...base, date: "2026-12-01", spendUah: 1 }, { ...base, date: "2026-11-15", spendUah: 999 }], ["date"]);
  assert.deepEqual(sortedChildren(tree, "spend", "desc", false).map(n => n.label), ["2026-12-01", "2026-11-30", "2026-11-15"]);
  assert.deepEqual(sortedChildren(tree, "spend", "desc", true).map(n => n.label), ["2026-11-15", "2026-11-30", "2026-12-01"]);
});

import { directionResult, eventLabel, googleEvents, leaves, metaEvents, rowResult } from "../packages/reporting/src/looqme-report.ts";

test("Meta events: one count per event, custom conversions named, other conversions kept", () => {
  const events = metaEvents({
    "action.offsite_conversion.fb_pixel_complete_registration": 4,
    "action.omni_complete_registration": 4,
    "action.offsite_conversion.custom.555": 9,
    "action.offsite_conversion.custom.777": 2,
    "action.offsite_conversion.fb_pixel_custom": 3,
    "action.post_engagement": 100,
    "action.link_click": 50
  }, { "555": "THINK — Читач статті", "777": "Something else" });
  assert.equal(events.registration, 4);           // pixel + omni are the same people
  assert.equal(events.readers, 9);                // custom conversion mapped by its name
  assert.equal(events["cc:777"], 2);
  assert.equal(events["m:action.offsite_conversion.fb_pixel_custom"], 3);
  assert.equal(events["m:action.post_engagement"], undefined); // engagement is not a conversion
  assert.equal(eventLabel("cc:777", { "777": "Something else" }), "CC: Something else");
});

test("Google conversion actions map onto the same events", () => {
  assert.deepEqual(googleEvents({ "GetBuzz - Start Trial": 3, "Sign-up": 2, "Call from ads": 1, "Zero": 0 }),
    { trial: 3, registration: 2, "g:Call from ads": 1 });
});

test("Direction results follow the brief and the data", () => {
  assert.deepEqual(directionResult("looqme-getbuzz", { registration: 10 }), { label: "Старт тріалу", ids: ["trial"] });
  assert.deepEqual(directionResult("looqme-think", { landing: 40, view_content: 0 }), { label: "Перегляди лендингу", ids: ["landing"] });
  assert.deepEqual(directionResult("looqme-think", { readers: 3, landing: 40 }), { label: "Читачі", ids: ["readers"] });
  assert.deepEqual(directionResult("looqme-hub", { lead: 5 }), { label: "Ліди", ids: ["lead"], perRow: true });
  const reports = directionResult("looqme-reports", { lead: 5, registration: 1 });
  assert.deepEqual(reports, { label: "Ліди / Реєстрації", ids: ["lead", "registration"], perRow: true });
  // One site sign-up fires both Lead and CompleteRegistration: counted once.
  assert.equal(rowResult(reports, { lead: 1, registration: 1 }), 1);
  assert.equal(rowResult(reports, { registration: 2 }), 2);
});

test("Event columns and flat campaign → creative pairs", () => {
  const a = { ...base, events: { trial: 2 } };
  const b = { ...base, creative: "Other", events: { trial: 1, lead: 1 } };
  const tree = pivot([a, b], ["campaign", "creative"]);
  assert.equal(metricValue(tree, "ev:trial"), 3);
  assert.equal(metricValue(tree, "ce:trial"), 830 / 3);
  const rows = leaves(tree);
  assert.deepEqual(rows.map((r) => r.path.map((n) => n.label).join(" → ")), ["GETBUZZ | reg → Video_01.mp4", "GETBUZZ | reg → Other"]);
});

test("Real LOOQME conversions: GA4 submit_form is a lead, YouTube subscriptions and IG follows are THINK subscribers", () => {
  assert.deepEqual(googleEvents({
    "Основной сайт - GA4 (web) submit_form": 2, "Основной сайт - GA4 (web) uk_lead": 1,
    "YouTube channel subscriptions": 3, "YouTube follow-on views": 22, "Lead form - Submit": 1
  }), { lead: 4, yt_subscribers: 3, yt_followon: 22 });
  const meta = metaEvents({ "action.onsite_conversion.ig_profile_visit": 40, "action.instagram_profile_follow": 7, "action.start_trial_website": 2 });
  assert.equal(meta.ig_profile_visit, 40);
  assert.equal(meta.ig_follows, 7);
  assert.equal(meta.trial, 2);
  assert.deepEqual(directionResult("looqme-think", { ig_follows: 7, yt_subscribers: 3 }), { label: "Підписники Instagram + Підписники YouTube", ids: ["ig_follows", "yt_subscribers"] });
  assert.deepEqual(directionResult("looqme-think", { ig_profile_visit: 40 }), { label: "Відвідування профілю IG", ids: ["ig_profile_visit"] });
});

test("Cost per subscriber uses only the spend of the platform that produces it", () => {
  const metaRow = { ...base, source: "meta", spendUah: 1000, events: { ig_follows: 10 } };
  const googleRow = { ...base, source: "google", currency: "UAH", spend: 300, spendUah: 300, events: { yt_subscribers: 3 } };
  const tree = pivot([metaRow, googleRow], []);
  assert.equal(metricValue(tree, "ce:ig_follows"), 100);
  assert.equal(metricValue(tree, "ce:yt_subscribers"), 100);
});

test("StartTrial from the 'conversions' field and Ads Manager 'results' are recognised; post likes are not conversions", () => {
  const events = metaEvents({
    "conversion.start_trial_total": 2, "result.onsite_conversion.ig_profile_visit": 413,
    "action.onsite_conversion.post_net_like": 274, "action.offsite_conversion.fb_pixel_custom": 16
  });
  assert.equal(events.trial, 2);
  assert.equal(events.ig_profile_visit, 413);
  assert.equal(events["m:action.onsite_conversion.post_net_like"], undefined);
  assert.equal(events["m:action.offsite_conversion.fb_pixel_custom"], 16);
});

test("Ads Manager results win over broader action/conversion counts", () => {
  const events = metaEvents({ "conversion.start_trial_total": 10, "action.offsite_conversion.fb_pixel_start_trial": 10, "result.offsite_conversion.fb_pixel_start_trial": 2 });
  assert.equal(events.trial, 2);
});

test("filters: field/operator/value like Keitaro", () => {
  const fact = { date: "2026-12-01", source: "google", account: "", project: "THINK", campaign: "THINK | YT | Випуск 04 | Shorts", adGroup: "—", creative: "A", keyword: "", searchTerm: "", format: "YouTube Shorts", image: null, spendUah: 1, spend: 1, currency: "UAH", impressions: 1, clicks: 0, results: 0, resultType: "—", views3s: null, thruplays: null };
  const parse = (s) => R.parseFilter(s);
  assert.equal(parse("nope:has:x"), null);
  assert.equal(parse("campaign:has:"), null);
  assert.ok(R.matchesFilters(fact, [parse("campaign:has:shorts")]));
  assert.ok(!R.matchesFilters(fact, [parse("campaign:not:випуск 04")]));
  assert.ok(R.matchesFilters(fact, [parse("source:eq:google ads"), parse("project:neq:reports")]));
  assert.equal(R.filterToParam(parse("format:eq:YouTube Shorts")), "format:eq:YouTube Shorts");
  assert.deepEqual(R.dateRange("2026-11-29", "2026-12-02"), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
});

test("results show what they consist of", () => {
  const hub = { label: "Ліди / Реєстрації", ids: ["lead", "registration"], perRow: true };
  assert.deepEqual(R.rowResultParts(hub, { lead: 2, registration: 2 }), { lead: 2 });
  assert.deepEqual(R.rowResultParts(hub, { registration: 3 }), { registration: 3 });
  const think = { label: "Підписники", ids: ["ig_follows", "yt_subscribers"] };
  assert.deepEqual(R.rowResultParts(think, { yt_subscribers: 2 }), { yt_subscribers: 2 });
  const f = (parts, results) => ({ ...base, results, resultType: "Ліди / Реєстрації", resultParts: parts });
  const node = R.pivot([f({ lead: 3 }, 3), f({ registration: 2 }, 2)], []);
  assert.equal(R.resultPartsLabel(node), "Ліди 3 · Реєстрації 2");
  assert.equal(R.resultPartsLabel(R.pivot([f({ lead: 3 }, 3)], [])), "Ліди");
});

test("UTactic: campaign names → directions; revenue and ROAS like Ads Manager", async () => {
  const { classifyFor } = await import("../packages/classification/src/looqme.ts");
  const c = (n) => classifyFor("utactic", n);
  assert.equal(c("CPA | META | пости з інст"), "cpa-ua");
  assert.equal(c("CPA | EN | тест постів – 27.11"), "cpa-en");
  assert.equal(c("CPA | SMS | діалоги"), "sms");
  assert.equal(c("THINK | EN | Professionalism, quality gear"), "think-en");
  assert.equal(c("THINK | Good times don’t last. Neither do bad."), "think-ua");
  assert.equal(c("JOB | ПОШУК ШВАЧОК | КИЇВ – перезапуск – 2"), "job");
  assert.equal(c("Старий тест"), null);
  assert.equal(classifyFor("looqme", "DO | GETBUZZ | 27.11"), "getbuzz");
  assert.equal(R.metaRevenue({ "action_value.omni_purchase": 2000, "action_value.offsite_conversion.fb_pixel_purchase": 1911.65 }), 1911.65);
  const fact = { ...base, spendUah: 587.01, results: 27, resultType: "Покупки", revenueUah: 1911.65 };
  const node = R.pivot([fact], []);
  assert.equal(R.formatMetric(node, "roas"), "3,26");
  assert.deepEqual(R.defaultColumns(["utactic-job"]), ["spend", "impressions", "clicks", "ctr", "cpm", "results", "cpa"]);
  assert.equal(R.defaultColumns(["utactic-job", "looqme-hub"]), null);
  assert.equal(R.directionResult("utactic-sms", { messaging: 5, purchase: 1 }).label, "Діалоги");
});

test("adLink prefers Instagram, then Facebook post, then Ads Manager", async () => {
  const { adLink } = await import("../packages/reporting/src/looqme-report.ts");
  assert.deepEqual(adLink({ instagram: "https://www.instagram.com/p/ABC/", story: "1_2", account: "act_5", adId: "9" }), { link: "https://www.instagram.com/p/ABC/", rank: 3 });
  assert.deepEqual(adLink({ story: "111_222", account: "act_5", adId: "9" }), { link: "https://www.facebook.com/111/posts/222", rank: 2 });
  assert.equal(adLink({ account: "act_5", adId: "9" }).link, "https://adsmanager.facebook.com/adsmanager/manage/ads?act=5&selected_ad_ids=9");
  assert.equal(adLink({ instagram: "javascript:alert(1)" }).link, null);
});

test("statuses: Meta/Google mapping, creative is as alive as its best ad, groupable", async () => {
  const r = await import("../packages/reporting/src/looqme-report.ts");
  assert.equal(r.metaStatus("ADSET_PAUSED"), "paused");
  assert.equal(r.metaStatus("DISAPPROVED"), "issue");
  assert.equal(r.googleStatus("ENABLED", "ENDED"), "off");
  assert.equal(r.googleStatus(undefined), "off");
  const base = { date: "2026-12-01", source: "meta", account: "a", project: "P", campaign: "C", adGroup: "G", keyword: "", searchTerm: "", format: "", image: null, spendUah: 1, spend: 1, currency: "USD", impressions: 1, clicks: 0, results: 0, resultType: "x", views3s: null, thruplays: null };
  const tree = r.pivot([{ ...base, creative: "A", adStatus: "paused" }, { ...base, creative: "A", adStatus: "active" }], ["creative"]);
  assert.equal([...tree.children.values()][0].status, "active");
  assert.equal(r.dimLabel({ ...base, creative: "A", adStatus: "issue" }, "status"), "Помилка");
});

test("profit = revenue − Meta spend, only from PROFIT_FROM", async () => {
  const r = await import("../packages/reporting/src/looqme-report.ts");
  r.setProfitFrom("2026-11-01");
  const base = { source: "meta", account: "a", project: "P", campaign: "C", adGroup: "G", creative: "X", keyword: "", searchTerm: "", format: "", image: null, spend: 1, currency: "USD", impressions: 1, clicks: 0, results: 0, resultType: "x", views3s: null, thruplays: null };
  const tree = r.pivot([
    { ...base, date: "2026-10-31", spendUah: 100, revenueUah: 500 },
    { ...base, date: "2026-11-01", spendUah: 100, revenueUah: 250 },
    { ...base, date: "2026-11-02", spendUah: 80, revenueUah: 0 }
  ], ["month"]);
  assert.equal(r.metricValue(tree, "profit"), 70);
  assert.equal(r.metricValue(tree, "netProfit"), 250 * 0.5 - 180);
  const oct = [...tree.children.values()].find((n) => n.label === "2026-10");
  assert.equal(r.metricValue(oct, "profit"), null);
  r.setProfitFrom(null);
  assert.equal(r.metricValue(r.pivot([{ ...base, date: "2026-11-05", spendUah: 1, revenueUah: 2 }], ["month"]), "profit"), null);
});
