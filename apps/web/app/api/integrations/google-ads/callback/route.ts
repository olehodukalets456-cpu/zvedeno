import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { createDatabase, ensureGoogleAdsTables } from "@zvedeno/database";
import { encryptSecret } from "@zvedeno/shared";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../../lib/auth/workspace-user";

const cookieName = "zvedeno_google_ads_oauth_state";
const origin = () => process.env.APP_URL ?? "https://traffb.online";
const customerId = () => (process.env.GOOGLE_ADS_CUSTOMER_ID || "8116290737").replace(/\D/g, "");

type Token = { access_token: string; refresh_token?: string; scope?: string; error?: string };
type UserProfile = { email?: string };

function finish(status: string) {
  const response = NextResponse.redirect(new URL("/projects?" + status, origin()));
  response.cookies.delete(cookieName);
  return response;
}

export async function GET(request: NextRequest) {
  const actor = await currentWorkspaceUser();
  if (!actor || !canManageWorkspace(actor)) return finish("error=google_ads_forbidden");
  const state = request.nextUrl.searchParams.get("state");
  const code = request.nextUrl.searchParams.get("code");
  const acceptedState = (await cookies()).get(cookieName)?.value;
  if (!state || !code || !acceptedState || state !== acceptedState ||
    request.nextUrl.searchParams.has("error")) return finish("error=google_ads_oauth_invalid_state");

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return finish("error=google_ads_oauth_not_configured");

  try {
    const redirectUri = new URL("/api/integrations/google-ads/callback", origin()).toString();
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, grant_type: "authorization_code"
      }), cache: "no-store"
    });
    if (!response.ok) throw new Error("Google OAuth token exchange HTTP " + response.status);
    const token = await response.json() as Token;
    if (!token.scope?.split(" ").includes("https://www.googleapis.com/auth/adwords")) {
      throw new Error("Google Ads reporting scope was not authorized");
    }
    const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + token.access_token }, cache: "no-store"
    });
    if (!profileResponse.ok) throw new Error("Google profile lookup HTTP " + profileResponse.status);
    const profile = await profileResponse.json() as UserProfile;
    if (!profile.email) throw new Error("Google account email missing");

    const { pool } = createDatabase();
    try {
      await ensureGoogleAdsTables(pool);
      // A refresh token is needed for daily unattended reporting; do not
      // silently replace it with a short-lived access token.
      const existing = await pool.query<{encrypted_refresh_token:string}>(
        "SELECT encrypted_refresh_token FROM google_ads_auth WHERE workspace_id=$1 AND customer_id=$2",
        [actor.workspaceId,customerId()]
      );
      const encrypted = token.refresh_token
        ? encryptSecret(token.refresh_token)
        : existing.rows[0]?.encrypted_refresh_token;
      if (!encrypted) throw new Error("Google did not provide a refresh token");
      await pool.query(
        `INSERT INTO google_ads_auth(workspace_id,customer_id,email,encrypted_refresh_token,status,last_error)
         VALUES ($1,$2,$3,$4,'active',NULL)
         ON CONFLICT(workspace_id,customer_id) DO UPDATE SET
           email=EXCLUDED.email, encrypted_refresh_token=EXCLUDED.encrypted_refresh_token,
           status='active',last_error=NULL,updated_at=now()`,
        [actor.workspaceId,customerId(),profile.email,encrypted]
      );
    } finally { await pool.end(); }
    return finish("googleAds=connected");
  } catch(error) {
    console.error("Google Ads OAuth failed", error instanceof Error ? error.message : "unknown");
    return finish("error=google_ads_oauth_failed");
  }
}
