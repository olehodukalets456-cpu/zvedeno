import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { createDatabase, publicReportShares } from "@zvedeno/database";
import { currentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { ProjectAnalyticsV2 } from "../../projects/[projectId]/project-analytics-v2";
import "../../projects/[projectId]/analytics/analytics.module.css";
import "../../projects/[projectId]/analytics/analytics-overrides.css";

export const dynamic = "force-dynamic";

type PublicReportPageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export default async function PublicReportPage({ params, searchParams }: PublicReportPageProps) {
  const actor = await currentWorkspaceUser();
  if (!actor) notFound();
  const { token } = await params;
  const query = await searchParams;
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) notFound();

  const { db, pool } = createDatabase();
  try {
    const tokenHash = hashToken(token);
    const [share] = await db
      .select({ id: publicReportShares.id, projectId: publicReportShares.projectId, workspaceId: publicReportShares.workspaceId })
      .from(publicReportShares)
      .where(and(eq(publicReportShares.tokenHash, tokenHash), isNull(publicReportShares.revokedAt)))
      .limit(1);

    if (!share || share.workspaceId !== actor.workspaceId) notFound();

    await db
      .update(publicReportShares)
      .set({
        lastViewedAt: new Date(),
        viewCount: sql`${publicReportShares.viewCount} + 1`,
        updatedAt: new Date()
      })
      .where(eq(publicReportShares.id, share.id));

    return (
      <ProjectAnalyticsV2
        projectId={share.projectId}
        query={query}
        publicMode
        publicBasePath={`/r/${token}`}
      />
    );
  } finally {
    await pool.end();
  }
}
