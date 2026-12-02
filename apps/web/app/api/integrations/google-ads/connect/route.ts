import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../../lib/auth/workspace-user";

const cookieName = "zvedeno_google_ads_oauth_state";
const origin = () => process.env.APP_URL ?? "https://traffb.online";

export async function GET() {
  const actor = await currentWorkspaceUser();
  if (!actor || !canManageWorkspace(actor)) {
    return NextResponse.redirect(new URL("/auth/sign-in?callbackUrl=/projects", origin()));
  }
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET || !process.env.TOKEN_ENCRYPTION_KEY) {
    return NextResponse.redirect(new URL("/projects?error=google_ads_oauth_not_configured", origin()));
  }
  const redirectUri = new URL("/api/integrations/google-ads/callback", origin()).toString();
  const state = randomUUID();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  // Keep Google Sheets scopes separate from Google Ads consent.
  url.searchParams.set("scope", "openid email profile https://www.googleapis.com/auth/adwords");
  const response = NextResponse.redirect(url);
  response.cookies.set(cookieName, state, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600
  });
  return response;
}
