/**
 * Dedicated routing for the LOOQME marketing workspace.
 *
 * Four reporting projects can share one Meta ad account, but a campaign belongs
 * to exactly one reporting direction. This must be applied while importing facts,
 * not only as a browser filter, otherwise spend is counted in several projects.
 */
export const LOOQME_META_ACCOUNT_ID = "act_112735379517842";
export const LOOQME_HISTORY_START = "2026-11-01";

export const LOOQME_PROJECTS = [
  { key: "looqme-hub", name: "LOOQME Hub", slug: "looqme-hub", resultMetric: "action.lead" },
  { key: "getbuzz", name: "GetBuzz", slug: "looqme-getbuzz", resultMetric: "action.complete_registration" },
  { key: "reports", name: "Reports", slug: "looqme-reports", resultMetric: "action.lead" },
  // Meta follow counts require their own verified metric mapping; never label link clicks as follows.
  { key: "think", name: "THINK", slug: "looqme-think", resultMetric: "action.link_click" }
] as const;

export type LooqmeDirection = (typeof LOOQME_PROJECTS)[number]["key"];

export function isLooqmeDirection(value: unknown): value is LooqmeDirection {
  return typeof value === "string" && LOOQME_PROJECTS.some((direction) => direction.key === value);
}

/** Priority mirrors the independently validated LOOQME Meta → Sheets exporter. */
export function classifyLooqmeCampaign(campaignName: string): LooqmeDirection | null {
  const name = (campaignName ?? "").toLocaleUpperCase("uk-UA");
  if (name.includes("THINK")) return "think";
  if (["GETBUZZ", "GET-BUZZ", "GET BUZZ", "GET_BUZZ"].some((token) => name.includes(token))) {
    return "getbuzz";
  }
  if (name.includes("REPORT") || name.includes("ЗВІТ")) return "reports";
  if (name.includes("LOOQME") || name.includes("LOOQ ME") || name.includes("HUB")) {
    return "looqme-hub";
  }
  return null;
}

export function belongsToLooqmeDirection(campaignName: string, direction: LooqmeDirection): boolean {
  return classifyLooqmeCampaign(campaignName) === direction;
}
