import { and, eq } from "drizzle-orm";
import { LOOQME_HISTORY_START, LOOQME_META_ACCOUNT_ID, LOOQME_PROJECTS } from "@zvedeno/classification";
import { adAccounts, createDatabase, projectAdAccounts, projects, reportRecipes } from "@zvedeno/database";

/**
 * Set up all four reporting directions for the same Meta account.
 * Safe to call again after a connection refresh. Does NOT run API backfills.
 */
export async function ensureLooqmeProjects(workspaceId: string): Promise<boolean> {
  const { db, pool } = createDatabase();
  try {
    const [account] = await db.select({
      id: adAccounts.id,
      currency: adAccounts.currency,
      timezone: adAccounts.timezone
    }).from(adAccounts).where(and(
      eq(adAccounts.workspaceId, workspaceId),
      eq(adAccounts.externalAccountId, LOOQME_META_ACCOUNT_ID)
    )).limit(1);
    if (!account) return false;

    await db.transaction(async (tx) => {
      for (const direction of LOOQME_PROJECTS) {
        const [created] = await tx
          .insert(projects)
          .values({
            workspaceId,
            slug: direction.slug,
            name: direction.name,
            currency: account.currency || "USD",
            timezone: account.timezone || "Europe/Kyiv"
          })
          .onConflictDoNothing({ target: [projects.workspaceId, projects.slug] })
          .returning({ id: projects.id });
        const [project] = created ? [created] : await tx
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.workspaceId, workspaceId), eq(projects.slug, direction.slug)))
          .limit(1);
        if (!project) throw new Error("Missing LOOQME project " + direction.slug);

        await tx
          .insert(projectAdAccounts)
          .values({ projectId: project.id, adAccountId: account.id, isPrimary: true, activeFrom: LOOQME_HISTORY_START })
          .onConflictDoNothing({ target: [projectAdAccounts.projectId, projectAdAccounts.adAccountId] });

        const [existing] = await tx.select({ id: reportRecipes.id })
          .from(reportRecipes)
          .where(and(eq(reportRecipes.projectId, project.id), eq(reportRecipes.enabled, true)))
          .limit(1);

        if (!existing) {
          await tx.insert(reportRecipes).values({
            workspaceId,
            projectId: project.id,
            name: direction.name + " Meta Ads reporting",
            config: {
              looqmeDirection: direction.key,
              startDate: LOOQME_HISTORY_START,
              resultMetric: direction.resultMetric,
              lookbackDays: 35,
              refreshMinutes: 1440,
              includeDaily: true,
              includeCreatives: true,
              includeCampaigns: true,
              includeFunnel: false,
              directionReportV2: false
            }
          });
        }
      }
    });
    return true;
  } finally {
    await pool.end();
  }
}
