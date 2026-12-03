import { NextResponse } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { resolveShare } from "../../../../../lib/dashboard-shares";

export const dynamic = "force-dynamic";

/** Creative previews for a view-only link; only assets of the shared directions. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; assetId: string }> }) {
  const { token, assetId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return new NextResponse(null, { status: 404 });
  const { pool } = createDatabase();
  try {
    const share = await resolveShare(pool, token);
    if (!share) return new NextResponse(null, { status: 404 });
    const result = await pool.query<{ content_type: string; bytes: Buffer }>(
      `SELECT ci.content_type, ci.bytes FROM creative_images ci
       JOIN media_assets m ON m.id = ci.media_asset_id
       JOIN projects p ON p.id = m.project_id
       WHERE ci.media_asset_id = $1 AND ci.workspace_id = $2 AND p.slug = ANY($3::text[])`,
      [assetId, share.workspaceId, share.projectSlugs]
    ).catch(() => ({ rows: [] as Array<{ content_type: string; bytes: Buffer }> }));
    const image = result.rows[0];
    if (!image || !/^image\/(jpeg|png|webp|gif|avif)\b/i.test(image.content_type)) return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(image.bytes), {
      headers: {
        "content-type": image.content_type,
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-robots-tag": "noindex"
      }
    });
  } finally {
    await pool.end();
  }
}
