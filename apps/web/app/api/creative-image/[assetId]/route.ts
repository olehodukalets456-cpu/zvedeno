import { NextResponse } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { currentWorkspaceUser } from "../../../../lib/auth/workspace-user";

export const dynamic = "force-dynamic";

/** Serves the archived creative preview; only to members of the owning workspace. */
export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return new NextResponse(null, { status: 404 });
  const user = await currentWorkspaceUser();
  if (!user) return new NextResponse(null, { status: 401 });
  const { pool } = createDatabase();
  try {
    const result = await pool.query<{ content_type: string; bytes: Buffer }>(
      "SELECT content_type, bytes FROM creative_images WHERE media_asset_id = $1 AND workspace_id = $2",
      [assetId, user.workspaceId]
    ).catch(() => ({ rows: [] as Array<{ content_type: string; bytes: Buffer }> }));
    const image = result.rows[0];
    if (!image || !/^image\/(jpeg|png|webp|gif|avif)\b/i.test(image.content_type)) return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(image.bytes), {
      headers: {
        "content-type": image.content_type,
        // URLs carry ?v=<fetched_at>, so a changed creative gets a new URL.
        "cache-control": "private, max-age=2592000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox"
      }
    });
  } finally {
    await pool.end();
  }
}
