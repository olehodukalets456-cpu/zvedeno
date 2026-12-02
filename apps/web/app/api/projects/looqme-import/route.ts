import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { LOOQME_HISTORY_START, LOOQME_META_ACCOUNT_ID, LOOQME_PROJECTS } from "@zvedeno/classification";
import { adAccounts, createDatabase, projectAdAccounts, projects, reportRecipes } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";

/**
 * Idempotent onboarding for four LOOQME reporting directions using ONE Meta account.
 * Does not start expensive API backfills inside a browser request and does not
 * touch other workspaces/projects, Meta tokens, or the old Google Sheet.
 */
export async function POST(request: NextRequest) {
  const actor = await currentWorkspaceUser();
  if (!actor || !canManageWorkspace(actor)) {
    return NextResponse.redirect(new URL("/projects?error=forbidden", request.url), 303);
  }

  const { db, pool } = createDatabase();
  try {
    const [account] = await db
      .select({
        id: adAccounts.id,
        currency: adAccounts.currency,
        timezone: adAccounts.timezone
      })
      .from(adAccounts)
      .where(and(
        eq(adAccounts.workspaceId, actor.workspaceId),
        eq(adAccounts.externalAccountId, LOOQME_META_ACCOUNT_ID)
      ))
      .limit(1);

    if (!account) {
      return NextResponse.redirect(new URL("/projects?error=looqme_account_missing", request.url), 303);
    }

    await db.transaction(async (tx) => {
      for (const direction of LOOQME_PROJECTS) {
        const [created] = await tx
          .insert(projects)
          .values({
            workspaceId: actor.workspaceId,
            slug: direction.slug,
            name: direction.name,
            currency: account.currency || "USD",
            timezone: account.timezone || "Europe/Kyiv"
          })
          .onConflictDoNothing({ target: [projects.workspaceId, projects.slug] })
          .returning({ id: projects.id });

        const [project] = created
          ? [created]
          : await tx
              .select({ id: projects.id })
              .from(projects)
              .where(and(
                eq(projects.workspaceId, actor.workspaceId),
                eq(projects.slug, direction.slug)
              ))
              .limit(1);
        if (!project) throw new Error("Could not resolve LOOQME project: " + direction.slug);

        await tx
          .insert(projectAdAccounts)
          .values({
            projectId: project.id,
            adAccountId: account.id,
            isPrimary: true,
            activeFrom: LOOQME_HISTORY_START
          })
          .onConflictDoNothing({
            target: [projectAdAccounts.projectId, projectAdAccounts.adAccountId]
          });

        const [recipe] = await tx
          .select({ id: reportRecipes.id, config: reportRecipes.config })
          .from(reportRecipes)
          .where(and(
            eq(reportRecipes.projectId, project.id),
            eq(reportRecipes.enabled, true)
          ))
          .limit(1);

        const requiredConfig = {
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
        };
        if (!recipe) {
          await tx.insert(reportRecipes).values({
            workspaceId: actor.workspaceId,
            projectId: project.id,
            name: `${direction.name} Meta Ads reporting`,
            config: requiredConfig
          });
        } else {
          // Keep user-customized report settings intact on repeat imports.
          await tx
            .update(reportRecipes)
            .set({
              config: { ...requiredConfig, ...recipe.config, looqmeDirection: direction.key },
              updatedAt: new Date()
            })
            .where(eq(reportRecipes.id, recipe.id));
        }
      }
    });

    return NextResponse.redirect(new URL("/projects?looqme=prepared", request.url), 303);
  } catch (error) {
    console.error("LOOQME project onboarding failed", error);
    return NextResponse.redirect(new URL("/projects?error=looqme_import_failed", request.url), 303);
  } finally {
    await pool.end();
  }
}
