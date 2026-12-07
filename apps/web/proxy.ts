import { NextResponse, type NextRequest } from "next/server";
import { auth } from "./lib/auth/server";
import { canManageWorkspace, resolveWorkspaceAccess, type AuthSessionUser } from "./lib/auth/workspace-user";

const SESSION_TOKEN_COOKIE = "__Secure-neon-auth.session_token";
const authApi = auth.handler();

type SessionRead =
  | { kind: "ok"; user: AuthSessionUser; setCookies: string[] }
  | { kind: "none" }
  | { kind: "unavailable" };

/**
 * Validates the session through the SDK's own get-session handler. With a
 * valid session_data cookie this is a local JWT check; when that 5-minute cache
 * cookie is missing it is re-minted from the long-lived session_token. The
 * fresh cookie is returned to the browser AND injected into this request, so
 * Server Components see it and never need to write cookies themselves.
 */
async function readSession(request: NextRequest): Promise<SessionRead> {
  const cookie = request.headers.get("cookie") ?? "";
  if (!cookie.includes(SESSION_TOKEN_COOKIE)) return { kind: "none" };
  try {
    const probe = new Request(new URL("/api/auth/get-session", request.url), {
      method: "GET",
      headers: { cookie, origin: request.nextUrl.origin }
    });
    const response = await authApi.GET(probe, { params: Promise.resolve({ path: ["get-session"] }) });
    if (response.status >= 500 || response.status === 429) return { kind: "unavailable" };
    const body = await response.json().catch(() => null) as { session?: unknown; user?: AuthSessionUser } | null;
    if (!response.ok || !body?.session || !body.user) return { kind: "none" };
    return { kind: "ok", user: body.user, setCookies: response.headers.getSetCookie() };
  } catch (error) {
    console.error("Session check failed", error instanceof Error ? error.message : "unknown");
    return { kind: "unavailable" };
  }
}

function mergeCookieHeader(original: string, setCookies: string[]): string {
  const jar = new Map<string, string>();
  for (const part of original.split(";")) {
    const index = part.indexOf("=");
    if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  for (const header of setCookies) {
    const [pair = "", ...attributes] = header.split(";");
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    const expired = attributes.some((attribute) => /^\s*max-age\s*=\s*0\s*$/i.test(attribute));
    if (expired) jar.delete(name);
    else jar.set(name, pair.slice(index + 1).trim());
  }
  return Array.from(jar.entries()).map(([name, value]) => `${name}=${value}`).join("; ");
}

function isApi(request: NextRequest): boolean {
  return request.nextUrl.pathname.startsWith("/api/");
}

function loginRedirect(request: NextRequest, error?: string): NextResponse {
  const wantsHtml = request.headers.get("accept")?.includes("text/html");
  if (isApi(request) && !wantsHtml && request.method === "GET") {
    return NextResponse.json({ error: error ?? "unauthenticated" }, { status: 401 });
  }
  const loginUrl = new URL("/auth/sign-in", request.url);
  if (request.method === "GET") {
    loginUrl.searchParams.set("callbackUrl", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  }
  if (error) loginUrl.searchParams.set("error", error);
  return NextResponse.redirect(loginUrl, 303);
}

function unavailableResponse(request: NextRequest): NextResponse {
  if (isApi(request)) return NextResponse.json({ error: "auth_unavailable" }, { status: 503, headers: { "retry-after": "5" } });
  return new NextResponse(
    "<!doctype html><meta charset=utf-8><meta http-equiv=refresh content=5>" +
    "<body style=\"background:#111;color:#ddd;font:14px Arial;padding:40px\">" +
    "Сервіс авторизації тимчасово не відповідає. Сесія збережена — сторінка оновиться автоматично.</body>",
    { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "5" } }
  );
}

function forbiddenResponse(request: NextRequest): NextResponse {
  const acceptsHtml = request.headers.get("accept")?.includes("text/html");
  if (acceptsHtml) {
    const url = new URL("/dashboard", request.url);
    url.searchParams.set("error", "forbidden");
    return NextResponse.redirect(url, 303);
  }
  return NextResponse.json({ error: "forbidden" }, { status: 403 });
}

/**
 * Zvedeno is LOOQME-only. Features of the old multi-client tool (Google Sheets
 * reports, AI analysis, manual metrics, per-project share links, demo) are
 * switched off so they cannot be reached at all, logged in or not.
 */
const RETIRED_API = [
  /^\/api\/projects\/[^/]+\/(ai-analyze|manual-metrics|manual-values|report-builder|share|sync)\/?$/,
  /^\/api\/reports(\/|$)/,
  /^\/api\/integrations\/google\//,
  // Manual project creation from the old tool: directions are provisioned from the client config.
  /^\/api\/projects\/?$/
];
const RETIRED_PAGES = [
  /^\/projects\/[^/]+\/?$/,
  /^\/projects\/[^/]+\/report-builder/,
  /^\/r\//,
  /^\/setup\/google/,
  /^\/demo/
];

export default async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === "/") return NextResponse.redirect(new URL("/dashboard", request.url), 307);
  if (RETIRED_API.some((pattern) => pattern.test(path))) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (RETIRED_PAGES.some((pattern) => pattern.test(path))) return NextResponse.redirect(new URL("/dashboard", request.url), 307);

  const session = await readSession(request);
  if (session.kind === "unavailable") return unavailableResponse(request);
  if (session.kind === "none") return loginRedirect(request);

  const access = await resolveWorkspaceAccess(session.user);
  if (access.status === "anonymous") return loginRedirect(request);
  if (access.status === "email_unverified") return loginRedirect(request, "verify_email");
  if (access.status !== "allowed") return loginRedirect(request, "not_invited");

  const pathname = request.nextUrl.pathname;
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  const isAdminOnly =
    pathname.startsWith("/api/users") ||
    pathname.startsWith("/api/integrations") ||
    pathname.startsWith("/api/dashboard/sync") ||
    pathname.startsWith("/api/dashboard/shares") ||
    pathname.startsWith("/dashboard/shares") ||
    (pathname === "/api/projects" && isMutation) ||
    (pathname.startsWith("/api/projects/") && pathname.endsWith("/sync")) ||
    pathname.startsWith("/api/projects/looqme-import") ||
    pathname.includes("/settings");

  if (isAdminOnly && !canManageWorkspace(access.user)) return forbiddenResponse(request);
  if (isMutation && access.user.role === "viewer") return forbiddenResponse(request);

  const headers = new Headers(request.headers);
  if (session.setCookies.length) {
    headers.set("cookie", mergeCookieHeader(request.headers.get("cookie") ?? "", session.setCookies));
  }
  const response = NextResponse.next({ request: { headers } });
  for (const cookie of session.setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

export const config = {
  matcher: [
    "/",
    "/demo",
    "/dashboard/:path*",
    "/dashboards",
    "/dashboards/:path*",
    "/projects/:path*",
    "/setup/:path*",
    "/users/:path*",
    "/api/dashboard/:path*",
    "/api/projects/:path*",
    "/api/users/:path*",
    "/api/integrations/:path*",
    "/api/reports/:path*",
    "/r/:path*"
  ]
};
