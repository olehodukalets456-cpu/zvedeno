import { NextRequest, NextResponse } from "next/server";
import { currentWorkspaceUser, canManageWorkspace } from "../../../../../lib/auth/workspace-user";
import { syncGoogleAdsWorkspace } from "../../../../../lib/google-ads-sync";

export const maxDuration = 120;

export async function POST(request: NextRequest) {
  const user = await currentWorkspaceUser();
  if (!user || !canManageWorkspace(user)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const url = new URL("/dashboard", process.env.APP_URL ?? request.nextUrl.origin);
  const form = await request.formData().catch(() => null);
  const projects = String(form?.get("projects") ?? "").split(",").filter((slug) => /^looqme-[a-z]+$/.test(slug));
  if (projects.length) url.searchParams.set("projects", projects.join(","));
  try {
    const result = await syncGoogleAdsWorkspace(user.workspaceId);
    url.searchParams.set("googleAds","synced");
    url.searchParams.set("googleCampaignRows",String(result.counts.campaign_day));
    url.searchParams.set("googleAdRows",String(result.counts.ad_day));
    url.searchParams.set("googleKeywordRows",String(result.counts.keyword_day));
    url.searchParams.set("googleSearchTermRows",String(result.counts.search_term_day));
    if (result.warnings.length) url.searchParams.set("googlePartial","1");
  } catch(error) {
    const msg=error instanceof Error?error.message:"unknown";
    console.error("Google Ads sync failed",msg);
    url.searchParams.set("error",msg.includes("Explorer")||msg.includes("production")?"google_ads_access_pending":"google_ads_sync_failed");
  }
  return NextResponse.redirect(url,303);
}
