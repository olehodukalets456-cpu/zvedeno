import type { ReactNode } from "react";
import { asc, and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { createDatabase, projects } from "@zvedeno/database";
import { currentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { ProjectNav } from "./project-nav";

type ProjectLayoutProps = {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
};

export const dynamic = "force-dynamic";

export default async function ProjectLayout({ children, params }: ProjectLayoutProps) {
  const { projectId } = await params;
  const currentUser = await currentWorkspaceUser();
  if (!currentUser) redirect(`/auth/sign-in?callbackUrl=/projects/${projectId}`);

  const { db, pool } = createDatabase();
  try {
    const projectOptions = await db
      .select({ id: projects.id, name: projects.name, slug: projects.slug })
      .from(projects)
      .where(and(eq(projects.workspaceId, currentUser.workspaceId), eq(projects.archived, false)))
      .orderBy(asc(projects.name));

    if (!projectOptions.some((project) => project.id === projectId)) {
      redirect("/projects?error=project_not_found");
    }

    const currentProject = projectOptions.find((project) => project.id === projectId);
    const allowed = new Set(["looqme-getbuzz", "looqme-hub", "looqme-reports", "looqme-think"]);
    const looqmeOnly = (process.env.APP_URL ?? "").includes("traffb.online");
    if (looqmeOnly && (!currentProject || !allowed.has(currentProject.slug))) {
      // Old generic LOOQME links contained all campaign directions together.
      // Route users to the correctly isolated Hub, never display mixed spend.
      const hub = projectOptions.find((project) => project.slug === "looqme-hub");
      redirect(hub ? `/projects/${hub.id}/analytics` : "/projects");
    }
    const visibleProjects = looqmeOnly || currentProject?.slug.startsWith("looqme-")
      ? projectOptions.filter((project) => allowed.has(project.slug))
      : projectOptions;

    return (
      <div className="workspaceProjectShell">
        <ProjectNav
          currentProjectId={projectId}
          projects={visibleProjects}
          userLabel={currentUser.name ?? currentUser.email}
          role={currentUser.role}
        />
        {children}
      </div>
    );
  } finally {
    await pool.end();
  }
}
