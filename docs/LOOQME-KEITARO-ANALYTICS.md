# LOOQME: Keitaro-style cross-platform analytics — implementation contract

Status: product specification accepted on 2026-12-02. This is **not** a claim that Google Ads is already connected.

## User goal

At `traffb.online`, switch between **GetBuzz**, **LOOQME Hub**, **Reports** and **THINK** while seeing consolidated and independently filtered **Meta Ads** / **Google Ads** data, with arbitrary groupings and metric columns (Keitaro-like analytics experience). Multiple directions share **one Meta ad account** (`112735379517842`) and may share **one Google Ads customer**. Direction is determined from campaign naming and verified overrides, **never from the ad-account ID**.

The existing Meta screenshot shows `DO | GETBUZZ`, `DO | LOOQME-REPORTS | META | UKR`, `DO | LOOQME-HUB | META`, and `THINK | випуск #4 - рілси` among other unrelated campaigns.

## Navigation and pivoting

1. Workspace-wide project switcher: GetBuzz, LOOQME Hub, Reports, THINK; selection opens that project's analytics.
2. Per-project source switcher: All / Meta / Google Ads.
3. Configurable dimensions, nested in arbitrary order where data supports them:
   - source/platform; account; campaign; ad set / ad group; ad; creative/asset; content unit (episode); format (Reels/Shorts/episode); funnel; date/week/month;
   - Google Search: **keyword** (the bidding criterion) vs **search term** (the user's actual query), match type, device, network; conversion action when supported.
4. Saved views: Summary, Daily, Monthly, Campaigns, Ad groups, Ads, Creatives, Keywords, Search terms, Video, Funnel; only show supported views for the selected source/campaign types.
5. Custom metric columns, date-range filtering, sorting, text search, nested expansion, CSV/Sheets export. Include both source metrics and derived KPIs, with clear source labels and currency.

## Data model: normalize and retain source detail

**The existing `daily_insights` table is Meta-specific** (`adAccountId` references `ad_accounts` / Meta connection). Do not put Google Ads rows into its Meta foreign key or label Google Sheets OAuth as Ads OAuth. Add distinct Google Ads connections/customers/project mapping and ingestion tables, then a read-only unified fact/view layer. No force-push schema migrations to production.

Each imported record retains:
- workspace ID; project ID (after routing); source (`meta` | `google_ads`); customer/ad-account ID; campaign ID + name; source entity ID; source report type/grain; local reporting date and source timezone; currency;
- ad set/ad group ID, ad ID, creative/asset ID and preview/media ID as supported;
- keyword criterion ID, text, match type, or separately a reported search term; these are different entities and not interchangeable;
- dimensions, available raw metric payload, breakdowns, conversion action category/name, attribution metadata, source timestamp, sync run and original source row (JSONB);
- **deterministic idempotency key**: source + account + report type + entity + day + segment/breakdown + attribution. Repeated daily fetches must UPSERT, not append duplicate spend.

Different report grains must have **different fact namespaces**: campaign-day, ad-day, keyword-day, search-term-day, ad-asset, conversion-action breakdown and video metrics must **never all be summed together**. A campaign total should come from a canonical grain, not from summing overlapping reports. Normalize Google `cost_micros / 1,000,000` (same account currency), preserve the unmodified API value too.

Maintain a source-specific metric catalog with type: additive / derived ratio / non-additive (e.g. reach, frequency) / unavailable. Aggregate additive numerator and denominator before calculating CTR, CPC, CPM, CPA, rate or ROAS. Do not sum reach across platforms or invent comparable conversions. Combined conversions are only meaningful once a common business event mapping is explicitly configured and validated; otherwise display source-separated results or N/A.

## Importers

### Meta Ads
Existing Meta backfill is the starting point. Capture the fullest accessible campaign, ad set, ad, creative/video metadata and Insights fields, including raw action arrays. Keep both creative-level stats and individual ad launches. Route each campaign to exactly one direction; do not duplicate rows when account is shared. Unknown campaign names should surface in an **Unassigned** review queue (not silently mapped to Hub, not destroyed).

### Google Ads
Implement separate Google Ads API OAuth scope `https://www.googleapis.com/auth/adwords` and Google Cloud project-based approved API access. Google Sheets OAuth currently present in Zvedeno is **not sufficient**.

Source-specific `GoogleAdsService.SearchStream` extraction, with stable source grain and date:
- `customer`, `campaign` for settings and campaign/day performance;
- `ad_group`, `ad_group_ad` for ad groups, ads, creative descriptions and daily performance;
- `keyword_view` / `ad_group_criterion` for configured keyword criterion, match type, impressions, clicks, cost, conversions, value;
- `search_term_view` for actually reported search queries and their metrics; use `campaign_search_term_view` where appropriate for Performance Max, **never treat a query as a configured keyword**;
- `asset`, `ad_group_ad_asset_view`, `asset_group_asset` and supported video/YouTube references for creative-level analysis; **do not sum asset metrics as if they were ad/campaign totals**;
- conversion action definitions and compatible segmented conversion reports, when exposed; video watch / quartile / TrueView / Shorts-specific fields where the chosen resource and campaign supports them.
- additional diagnostic slices (device, network, geo, placement) on their **own grains**, where accessible.

Only request fields supported by the API version and compatible with each GAQL resource. A missing or withheld search term is **not zero performance**; Google omits some terms for privacy/low-volume reasons. For Performance Max and some YouTube campaign types keyword or exact asset metrics may not be available. UI must indicate unavailable rather than fabricate.

### THINK editorial view
THINK is one direction with internal content grouping:
- Meta: Reels;
- Google: YouTube Shorts;
- both channels: individually promoted episodes (`випуск #N` / explicit verified episode IDs).
Store format and episode as **independent dimensions**; a Reel for episode 4 is both `format=reels` and `episode=4`. Prefer explicit ad format and creative/video ID to name guesses. If episode/format is unclear, leave unassigned for editorial correction.

## Required invariants / tests

1. One campaign -> one direction across Meta and Google; overlapping tokens `THINK GETBUZZ REPORTS` resolved with documented priority; unknown names in review queue.
2. Meta `act_112735379517842` backfills from **2026-11-01**; compare total direction spend against existing LOOQME export/Sheet for the same date, currency and attribution setting.
3. `All sources` spend equals Meta + Google spend at the canonical non-overlapping grain and normalized currency; source-only totals remain unchanged.
4. Campaign/day total is **not** doubled by ad/day, keyword, search term, asset, conversion-action or device reports.
5. `THINK → Google → Shorts → Creative` and `THINK → Meta → Reels → Episode` show their actual video units, not Google Search keywords.
6. `Reports → Google → Keywords` shows configured keywords, while `Search terms` shows the actual reported queries and their independent conversion stats.
7. Conversion action and meaning (lead, registration, video views, follows, site visit) never silently relabelled as one universal `results` metric.
8. Missing data stays unknown/null with provenance; no fake qualified leads, follows, purchases, revenue or conversions.
9. Pagination, retries, source scopes, token encryption, incremental sync, late-conversion backfill, failed-sync visibility, and timestamp freshness.
10. Preview/CI and data reconciliation complete **before** production migration; keep old exporter and Sheets as rollback.

## Rollout sequence

1. Confirm access: Meta account connection in Zvedeno; Google Ads Cloud API access, customer ID, ads OAuth and permissions.
2. Add Google Ads schema safely through reviewed migrations (not Vercel build-time force push).
3. Implement GAQL source importers + persistent raw/source-grained fact storage + tests, and baseline Meta reconciliation.
4. Build unified source-aware pivot engine and UI tabs/filters, including keyword/search-term and THINK video views.
5. Validate period/currency/attribution totals against both ad interfaces and old Sheet; then switch domain and hourly sync.

References: Google Ads API reporting resource docs, keyword_view, search_term_view, Performance Max reporting; see https://developers.google.com/google-ads/api/fields/v26/overview and https://developers.google.com/google-ads/api/performance-max/reporting
