import { NextRequest, NextResponse } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { auth } from "../../../../lib/auth/server";

const handler = auth.handler();

export const GET = handler.GET;

/**
 * Zvedeno is private. New auth accounts may be created only for an email the
 * owner already added on the Users page (or to bootstrap an empty workspace).
 * Social / anonymous sign-in would create accounts without that check, so they
 * are closed entirely.
 */
async function signUpAllowed(email: string): Promise<boolean> {
  const { pool } = createDatabase();
  try {
    const slug = process.env.DEFAULT_WORKSPACE_SLUG ?? "personal";
    const result = await pool.query<{ invited: boolean; empty: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM users u
                 JOIN workspace_members m ON m.user_id = u.id
                 JOIN workspaces w ON w.id = m.workspace_id
                 WHERE w.slug = $1 AND lower(u.email) = lower($2)) AS invited,
         NOT EXISTS (SELECT 1 FROM workspace_members m
                     JOIN workspaces w ON w.id = m.workspace_id WHERE w.slug = $1) AS empty`,
      [slug, email]
    );
    const row = result.rows[0];
    return Boolean(row?.invited || row?.empty);
  } finally {
    await pool.end();
  }
}

function closed(message: string) {
  return NextResponse.json({ code: "SIGN_UP_CLOSED", message }, { status: 403 });
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = request.nextUrl.pathname;
  if (/\/sign-in\/(social|anonymous|oauth2)|\/sign-up\/(?!email$)/.test(path)) {
    return closed("Цей спосіб входу вимкнено.");
  }
  if (path.endsWith("/sign-up/email")) {
    const body = await request.clone().json().catch(() => ({})) as { email?: unknown };
    const email = typeof body.email === "string" ? body.email.trim() : "";
    let allowed = false;
    try {
      allowed = Boolean(email) && await signUpAllowed(email);
    } catch (error) {
      console.error("Sign-up invite check failed", error instanceof Error ? error.message : "unknown");
    }
    if (!allowed) return closed("Реєстрація тільки за запрошенням власника.");
  }
  return handler.POST(request, context as never);
}
