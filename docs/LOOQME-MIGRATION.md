# LOOQME → Zvedeno migration (no downtime)

## Target
One Zvedeno workspace with four switchable reporting projects:
- LOOQME Hub
- GetBuzz
- Reports
- THINK

One Meta ad account: `act_112735379517842`. Historical start: `2026-11-01`.
Each project has summary, daily, monthly, campaigns, creatives and funnel groupings.
Meta and Google Ads must remain separate sources until their metrics are reconciled.

**Pipedrive is not part of the current migration.** No unverified qualified leads, purchases or trial starts should be filled with zeros.

## Existing systems (keep unchanged until reconciliation)
- Working Meta exporter: [LOOQME GitHub](https://github.com/olehodukalets456-cpu/LOOQME).
- Reference [Google Sheet](https://docs.google.com/spreadsheets/d/1MGgE2w-Sodol1GirnHGdUOVPrptDX2KTZf_4N2xtZos/edit).
- Reference period: `2026-11-01` through `2026-12-01`. Check spend per direction, ad-level totals, and attributed action types against Meta.
- Existing Zvedeno Vercel project and Neon database hold real historical projects. Do NOT drop, reset or replace their tables.

## Implemented in this branch
- LOOQME campaign classification and four direction presets.
- Meta ingestion honors `reportRecipes.config.looqmeDirection`. Campaigns and ad-day facts belonging to another direction are excluded **before** being persisted.
- Idempotent `POST /api/projects/looqme-import`: uses only the connected Meta account inside the authenticated user's workspace, creates/link four project records and report recipes, and performs no immediate slow API calls.
- Project selector opens the selected project's analytics. LOOQME analytics adds summary, daily, monthly, campaign, creative and funnel presets.
- Build-time OAuth redirect patching now respects `APP_URL` rather than a hardcoded former domain.
- The failing GitHub hourly schedule is replaced with a **manual-only** backup job. Vercel Cron remains production scheduler.
- Vercel build no longer runs `drizzle-kit push --force` against the production DB.

## Still required before switching
1. Choose and own the **new exact domain**. Add it to the existing Vercel `zvedeno` project, verify DNS, and assign production only after tested preview.
2. Set `APP_URL=https://NEW_DOMAIN` for production, and update **Meta Allowed OAuth Redirect URI** `https://NEW_DOMAIN/api/integrations/meta/callback`, **Google Authorized Redirect URI** `https://NEW_DOMAIN/api/integrations/google/callback`. Verify Neon Auth callback/allowed-origins if applicable. Never paste credentials into GitHub source.
3. Ensure `CRON_SECRET` is configured in **Vercel**, and that protected `/api/cron/hourly-sync` actually returns success; GitHub backup manually requires the same secret plus `ZVEDENO_BASE_URL`.
4. Link Meta account `act_112735379517842` in Zvedeno. It is **not present in the existing Zvedeno Neon database as of 2026-12-02**. Use Meta OAuth or a separately supplied System User Token configured as a Vercel secret. A token in LOOQME GitHub Secrets cannot automatically be read from Zvedeno.
5. Run one-click project setup on /projects. Start full backfill per project from 2026-11-01; confirm that an ad-day from one campaign exists in exactly one LOOQME direction.
6. Reconcile Meta spend and result metrics against the old Sheet for the same date range/currency/attribution settings. Keep old exporter scheduled until two consistent daily runs are verified, then explicitly disable the old exporter.
7. **Google Ads is not connected yet.** Existing Google OAuth/Sheets access is **not** a Google Ads data connector. Implement a separate Google Ads ingestion with Google Ads API developer token + ads OAuth (`https://www.googleapis.com/auth/adwords`) and customer ID; then reconcile campaign and ad data before combining totals.
8. Pipedrive may be implemented later as an independent CRM source, keyed to actual lead IDs and preserved attribution.

## Non-negotiable data rules
- No double-counting Meta ad-day spend when the same account serves multiple direction projects.
- No fake Google Ads metrics or combined totals until Google Ads API is connected.
- Recompute CTR/CPC/CPA and stage conversion rates from sums, never average percentage values.
- Unknown LOOQME campaign names must be logged/reviewed, not silently assigned to a random project.
- Missing StartTrial and qualified-lead events remain missing until verified.
- Preserve existing Zvedeno projects and keep the working LOOQME Sheet as rollback until cutover.
