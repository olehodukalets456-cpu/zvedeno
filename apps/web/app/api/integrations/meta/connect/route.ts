import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

const requiredEnv = [
  "META_APP_ID",
  "META_APP_SECRET",
  "META_GRAPH_API_VERSION",
  "TOKEN_ENCRYPTION_KEY"
] as const;

const oauthStateCookie = "zvedeno_meta_oauth_states";

function runtimeOrigin(request: NextRequest | undefined) {
  const origin = process.env.APP_URL ?? request?.nextUrl?.origin ?? "http://localhost:3000";
  return origin.endsWith("/") ? origin.slice(0, -1) : origin;
}

export async function GET(request: NextRequest) {
  const missing = requiredEnv.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    return NextResponse.redirect(new URL("/setup?error=meta_not_configured", runtimeOrigin(request)));
  }

  const state = randomUUID();
  const previousStates = request.cookies
    .get(oauthStateCookie)
    ?.value.split(",")
    .filter(Boolean)
    .slice(-4) ?? [];
  const acceptedStates = [...previousStates, state];

  const version = process.env.META_GRAPH_API_VERSION!;
  const authorizationUrl = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
  authorizationUrl.searchParams.set("client_id", process.env.META_APP_ID!);
  authorizationUrl.searchParams.set("redirect_uri", new URL("/api/integrations/meta/callback", runtimeOrigin(request)).toString());
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("response_type", "code");

  const configurationId = process.env.META_LOGIN_CONFIG_ID?.trim();
  if (configurationId) {
    authorizationUrl.searchParams.set("config_id", configurationId);
  } else {
    authorizationUrl.searchParams.set("scope", "ads_read,business_management");
  }

  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set(oauthStateCookie, acceptedStates.join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 10 * 60,
    path: "/"
  });

  return response;
}
