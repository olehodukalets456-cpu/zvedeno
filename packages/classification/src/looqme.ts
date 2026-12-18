/**
 * Client configuration. One codebase serves several isolated deployments
 * (own domain, database and users); ZVEDENO_CLIENT picks the client.
 *
 * A campaign belongs to exactly one reporting direction. This is applied while
 * importing facts, not only as a browser filter, otherwise spend is counted in
 * several projects. The LOOQME_* names are kept for the existing call sites and
 * always describe the active client.
 */
export type ClientDirection = {
  key: string;
  name: string;
  slug: string;
  resultMetric: string;
  /** Market / group label for combined views ("UA", "EN"). */
  group?: string;
};

export type ClientConfig = {
  id: "looqme" | "utactic";
  brand: string;
  tagline: string;
  metaAccountId: string;
  historyStart: string;
  /** First day the "Прибуток" column counts (only for clients that track revenue). */
  profitFrom?: string;
  /** Share of revenue left after the cost of goods, for "Чистий прибуток". */
  profitMargin?: number;
  directions: ClientDirection[];
  classify: (campaignName: string) => string | null;
  /** Combined views shown next to the directions, e.g. all UA directions. */
  groups: Array<{ label: string; slugs: string[] }>;
  /** Report tab opened by default. */
  defaultReport: string;
  /** Has Google Ads for this client. */
  google: boolean;
  /** Currency every amount is shown in. */
  currency: "UAH" | "USD";
};

const LOOQME: ClientConfig = {
  id: "looqme",
  brand: "LOOQME · Traffic",
  tagline: "Аналітика LOOQME: кампанії, креативи, Meta та Google Ads в одному кабінеті.",
  metaAccountId: "act_112735379517842",
  historyStart: "2026-11-01",
  directions: [
    { key: "looqme-hub", name: "LOOQME Hub", slug: "looqme-hub", resultMetric: "action.lead" },
    { key: "getbuzz", name: "GetBuzz", slug: "looqme-getbuzz", resultMetric: "action.complete_registration" },
    { key: "reports", name: "Reports", slug: "looqme-reports", resultMetric: "action.lead" },
    // Meta follow counts require their own verified metric mapping; never label link clicks as follows.
    { key: "think", name: "THINK", slug: "looqme-think", resultMetric: "action.link_click" }
  ],
  /** Priority mirrors the independently validated LOOQME Meta → Sheets exporter. */
  classify(campaignName) {
    const name = (campaignName ?? "").toLocaleUpperCase("uk-UA");
    if (name.includes("THINK")) return "think";
    if (["GETBUZZ", "GET-BUZZ", "GET BUZZ", "GET_BUZZ"].some((token) => name.includes(token))) return "getbuzz";
    if (name.includes("REPORT") || name.includes("ЗВІТ")) return "reports";
    if (name.includes("LOOQME") || name.includes("LOOQ ME") || name.includes("HUB")) return "looqme-hub";
    return null;
  },
  groups: [],
  defaultReport: "campaigns",
  google: true,
  currency: "UAH"
};

const UTACTIC: ClientConfig = {
  id: "utactic",
  brand: "UTactic · Traffic",
  tagline: "Аналітика UTactic: напрями, креативи й динаміка Meta Ads в одному кабінеті.",
  metaAccountId: "act_476407419142155",
  historyStart: "2026-01-01",
  profitFrom: "2026-11-01",
  profitMargin: 0.5,
  directions: [
    { key: "cpa-ua", name: "CPA · UA", slug: "utactic-cpa-ua", resultMetric: "action.offsite_conversion.fb_pixel_purchase", group: "UA" },
    { key: "cpa-en", name: "CPA · EN", slug: "utactic-cpa-en", resultMetric: "action.offsite_conversion.fb_pixel_purchase", group: "EN" },
    { key: "sms", name: "CPA · SMS", slug: "utactic-sms", resultMetric: "action.onsite_conversion.messaging_conversation_started_7d", group: "UA" },
    { key: "think-ua", name: "THINK · UA", slug: "utactic-think-ua", resultMetric: "action.link_click", group: "UA" },
    { key: "think-en", name: "THINK · EN", slug: "utactic-think-en", resultMetric: "action.link_click", group: "EN" },
    { key: "job", name: "JOB", slug: "utactic-job", resultMetric: "action.lead", group: "UA" }
  ],
  /** Names look like "CPA | META | …", "CPA | EN | …", "CPA | SMS | …", "THINK | EN | …", "THINK | …", "JOB | …". */
  classify(campaignName) {
    const parts = (campaignName ?? "").toLocaleUpperCase("uk-UA").split("|").map((part) => part.trim());
    const [head, second] = [parts[0] ?? "", parts[1] ?? ""];
    if (head === "CPA") {
      if (second === "SMS") return "sms";
      if (second === "EN") return "cpa-en";
      if (second === "META" || second === "UA") return "cpa-ua";
      return null;
    }
    if (head === "THINK") return second === "EN" ? "think-en" : "think-ua";
    if (head === "JOB") return "job";
    return null;
  },
  groups: [
    { label: "UA разом", slugs: ["utactic-cpa-ua", "utactic-sms", "utactic-think-ua", "utactic-job"] },
    { label: "EN разом", slugs: ["utactic-cpa-en", "utactic-think-en"] }
  ],
  defaultReport: "creatives",
  google: false,
  currency: "USD"
};

const CLIENTS = { looqme: LOOQME, utactic: UTACTIC } as const;

/** The client of this deployment (env ZVEDENO_CLIENT, default LOOQME). */
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
export const CLIENT: ClientConfig = CLIENTS[(env.ZVEDENO_CLIENT ?? "looqme") as keyof typeof CLIENTS] ?? LOOQME;

export const LOOQME_META_ACCOUNT_ID = CLIENT.metaAccountId;
export const LOOQME_HISTORY_START = CLIENT.historyStart;
export const LOOQME_PROJECTS: readonly ClientDirection[] = CLIENT.directions;

export type LooqmeDirection = string;

export function isLooqmeDirection(value: unknown): value is LooqmeDirection {
  return typeof value === "string" && LOOQME_PROJECTS.some((direction) => direction.key === value);
}

export function classifyLooqmeCampaign(campaignName: string): LooqmeDirection | null {
  return CLIENT.classify(campaignName);
}

export function belongsToLooqmeDirection(campaignName: string, direction: LooqmeDirection): boolean {
  return classifyLooqmeCampaign(campaignName) === direction;
}

/** For tests: classify with a specific client regardless of the environment. */
export function classifyFor(clientId: keyof typeof CLIENTS, campaignName: string): string | null {
  return CLIENTS[clientId].classify(campaignName);
}
