import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { BASE_SCHEMA, createDatabase } from "@zvedeno/database";

export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * One-time setup of a fresh client database: base schema, the workspace and
 * its owner (so nobody else can claim an empty workspace by signing up first).
 * Does nothing to a database that already has the schema.
 */
export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { ownerEmail?: string; ownerName?: string };
  const email = String(body.ownerEmail ?? "").trim().toLocaleLowerCase("en-US");
  if (!/^\S+@\S+\.\S+$/.test(email)) return NextResponse.json({ ok: false, error: "owner_email_required" }, { status: 400 });

  const slug = process.env.DEFAULT_WORKSPACE_SLUG ?? "personal";
  const name = process.env.DEFAULT_WORKSPACE_NAME ?? "Workspace";
  const { pool } = createDatabase();
  const client = await pool.connect();
  try {
    const exists = await client.query<{ present: boolean }>("SELECT to_regclass('public.workspaces') IS NOT NULL AS present");
    let created = false;
    await client.query("BEGIN");
    if (!exists.rows[0]?.present) {
      for (const statement of BASE_SCHEMA) await client.query(statement);
      created = true;
    }
    const workspace = await client.query<{ id: string }>(
      `INSERT INTO workspaces (name, slug) VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id`, [name, slug]);
    const members = await client.query<{ total: number }>(
      "SELECT count(*)::int AS total FROM workspace_members WHERE workspace_id = $1", [workspace.rows[0]!.id]);
    let owner = false;
    if (!members.rows[0]?.total) {
      const user = await client.query<{ id: string }>(
        `INSERT INTO users (email, name) VALUES ($1, $2)
         ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`, [email, body.ownerName ?? email.split("@")[0]]);
      await client.query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
        [workspace.rows[0]!.id, user.rows[0]!.id]);
      owner = true;
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, schemaCreated: created, ownerCreated: owner });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Bootstrap failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "bootstrap_failed" }, { status: 500 });
  } finally {
    client.release();
    await pool.end();
  }
}
