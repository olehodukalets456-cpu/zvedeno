import fs from "node:fs";

// Single source of truth for the public site URL: APP_URL in Vercel environments.
function patchFile(path, transform) {
  let source = fs.readFileSync(path, "utf8");
  const next = transform(source);
  if (next === source) throw new Error(`No domain migration changes applied to ${path}`);
  fs.writeFileSync(path, next);
  console.log(`Migrated production origin in ${path}`);
}

const runtimeOriginHelper = `function runtimeOrigin(request: NextRequest | undefined) {\\n  const origin = process.env.APP_URL ?? request?.nextUrl?.origin ?? "http://localhost:3000";\\n  return origin.endsWith("/") ? origin.slice(0, -1) : origin;\\n}\\n\\n`;

patchFile("apps/web/app/setup/page.tsx", (source) =>
  source.replace('  "META_REDIRECT_URI",\n', "")
);

patchFile("apps/web/app/api/integrations/meta/connect/route.ts", (source) => {
  source = source.replace('  "META_REDIRECT_URI",\n', "");
  source = source.replace('const oauthStateCookie = "zvedeno_meta_oauth_states";\n\n', `const oauthStateCookie = "zvedeno_meta_oauth_states";\n\n${runtimeOriginHelper}`);
  source = source.replace('return NextResponse.redirect(new URL("/setup?error=meta_not_configured", process.env.APP_URL ?? "http://localhost:3000"));', 'return NextResponse.redirect(new URL("/setup?error=meta_not_configured", runtimeOrigin(request)));');
  source = source.replace('authorizationUrl.searchParams.set("redirect_uri", process.env.META_REDIRECT_URI!);', 'authorizationUrl.searchParams.set("redirect_uri", new URL("/api/integrations/meta/callback", runtimeOrigin(request)).toString());');
  return source;
});

patchFile("apps/web/app/api/integrations/meta/callback/route.ts", (source) => {
  source = source.replace('const legacyOauthStateCookie = "zvedeno_meta_oauth_state";\n\n', `const legacyOauthStateCookie = "zvedeno_meta_oauth_state";\n\n${runtimeOriginHelper}`);
  source = source.replace('function appUrl(path: string, params: Record<string, string> = {}) {\n  const url = new URL(path, process.env.APP_URL ?? "http://localhost:3000");', 'function appUrl(request: NextRequest, path: string, params: Record<string, string> = {}) {\n  const url = new URL(path, runtimeOrigin(request));');
  source = source.replace('function oauthFailure(error: string) {\n  const response = NextResponse.redirect(appUrl("/setup", { error }));', 'function oauthFailure(request: NextRequest, error: string) {\n  const response = NextResponse.redirect(appUrl(request, "/setup", { error }));');
  source = source.replaceAll('return oauthFailure("', 'return oauthFailure(request, "');
  source = source.replace('  const redirectUri = process.env.META_REDIRECT_URI;\n  if (!version || !appId || !appSecret || !redirectUri) {', '  const redirectUri = new URL("/api/integrations/meta/callback", runtimeOrigin(request)).toString();\n  if (!version || !appId || !appSecret) {');
  source = source.replace('NextResponse.redirect(appUrl("/setup/accounts", {', 'NextResponse.redirect(appUrl(request, "/setup/accounts", {');
  return source;
});

patchFile("apps/web/app/api/integrations/meta/system-user/connect/route.ts", (source) => {
  source = source.replace('import { NextResponse } from "next/server";', 'import { NextRequest, NextResponse } from "next/server";');
  source = source.replace('function appUrl(path: string, params: Record<string, string> = {}) {\n  const url = new URL(path, process.env.APP_URL ?? "http://localhost:3000");', `${runtimeOriginHelper}function appUrl(request: NextRequest, path: string, params: Record<string, string> = {}) {\n  const url = new URL(path, runtimeOrigin(request));`);
  source = source.replace('export async function GET() {', 'export async function GET(request: NextRequest) {');
  source = source.replaceAll('appUrl("/setup",', 'appUrl(request, "/setup",');
  source = source.replaceAll('appUrl("/setup/accounts",', 'appUrl(request, "/setup/accounts",');
  return source;
});

patchFile("apps/web/app/api/integrations/google/connect/route.ts", (source) => {
  source = source.replace('import { randomUUID } from "node:crypto";\nimport { NextRequest, NextResponse } from "next/server";\n\n', `import { randomUUID } from "node:crypto";\nimport { NextRequest, NextResponse } from "next/server";\n\n${runtimeOriginHelper}`);
  source = source.replace('  const redirectUri = process.env.GOOGLE_REDIRECT_URI;\n  if (!projectId || !clientId || !process.env.GOOGLE_CLIENT_SECRET || !redirectUri || !process.env.TOKEN_ENCRYPTION_KEY) {\n    const url = new URL("/setup/google", process.env.APP_URL ?? "http://localhost:3000");', '  const redirectUri = new URL("/api/integrations/google/callback", runtimeOrigin(request)).toString();\n  if (!projectId || !clientId || !process.env.GOOGLE_CLIENT_SECRET || !process.env.TOKEN_ENCRYPTION_KEY) {\n    const url = new URL("/setup/google", runtimeOrigin(request));');
  return source;
});

patchFile("apps/web/app/api/integrations/google/callback/route.ts", (source) => {
  source = source.replace('type GoogleUserInfo = {', `${runtimeOriginHelper}type GoogleUserInfo = {`);
  source = source.replace('function setupUrl(projectId: string, params: Record<string, string>): URL {\n  const url = new URL("/setup/google", process.env.APP_URL ?? "http://localhost:3000");', 'function setupUrl(request: NextRequest, projectId: string, params: Record<string, string>): URL {\n  const url = new URL("/setup/google", runtimeOrigin(request));');
  source = source.replaceAll('setupUrl(projectId,', 'setupUrl(request, projectId,');
  source = source.replace('  const redirectUri = process.env.GOOGLE_REDIRECT_URI;\n  if (!clientId || !clientSecret || !redirectUri) {', '  const redirectUri = new URL("/api/integrations/google/callback", runtimeOrigin(request)).toString();\n  if (!clientId || !clientSecret) {');
  return source;
});

console.log("OAuth and redirects now derive their origin from APP_URL");
