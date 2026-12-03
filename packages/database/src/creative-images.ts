import type { Pool } from "pg";

/**
 * Permanent copies of creative previews. Meta CDN URLs are signed and expire
 * within days, so the dashboard serves these bytes from our own domain.
 */
let ready: Promise<void> | null = null;

export function ensureCreativeImagesTable(pool: Pool): Promise<void> {
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS creative_images (
      media_asset_id uuid PRIMARY KEY REFERENCES media_assets(id) ON DELETE CASCADE,
      workspace_id uuid NOT NULL,
      source_url text NOT NULL,
      content_type text NOT NULL,
      bytes bytea NOT NULL,
      fetched_at timestamptz NOT NULL DEFAULT now()
    )`).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

const MAX_BYTES = 2_000_000;

async function download(url: string): Promise<{ type: string; bytes: Buffer } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    const type = response.headers.get("content-type") ?? "";
    // Raster formats only: an SVG served from our origin could carry script.
    if (!response.ok || !/^image\/(jpeg|png|webp|gif|avif)\b/i.test(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= MAX_BYTES ? { type, bytes } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads each new/changed source URL once. Never throws: previews are best-effort. */
export async function archiveCreativeImages(
  pool: Pool,
  workspaceId: string,
  items: Array<{ assetId: string; url: string }>,
  limit = 300
): Promise<{ stored: number; failed: number }> {
  const result = { stored: 0, failed: 0 };
  if (!items.length) return result;
  try {
    await ensureCreativeImagesTable(pool);
    const existing = await pool.query<{ media_asset_id: string; source_url: string }>(
      "SELECT media_asset_id, source_url FROM creative_images WHERE media_asset_id = ANY($1::uuid[])",
      [items.map((item) => item.assetId)]
    );
    const known = new Map(existing.rows.map((row) => [row.media_asset_id, row.source_url]));
    // Signed CDN URLs change their query string on every sync; compare the path only.
    const path = (url: string) => url.split("?")[0];
    const todo = items.filter((item) => !known.has(item.assetId) || path(known.get(item.assetId)!) !== path(item.url)).slice(0, limit);
    for (let i = 0; i < todo.length; i += 6) {
      await Promise.all(todo.slice(i, i + 6).map(async (item) => {
        const image = await download(item.url);
        if (!image) { result.failed += 1; return; }
        await pool.query(
          `INSERT INTO creative_images (media_asset_id, workspace_id, source_url, content_type, bytes)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (media_asset_id) DO UPDATE SET source_url = EXCLUDED.source_url,
             content_type = EXCLUDED.content_type, bytes = EXCLUDED.bytes, fetched_at = now()`,
          [item.assetId, workspaceId, item.url, image.type, image.bytes]
        );
        result.stored += 1;
      }));
    }
  } catch (error) {
    console.warn("Creative image archive skipped", error instanceof Error ? error.message : "unknown");
  }
  return result;
}
