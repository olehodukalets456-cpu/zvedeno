import { and, count, eq } from "drizzle-orm";
import { createDatabase, users, workspaceMembers, workspaces } from "@zvedeno/database";
import { auth } from "./server";

export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

export type CurrentWorkspaceUser = {
  id: string;
  email: string;
  name: string | null;
  imageUrl: string | null;
  role: WorkspaceRole;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
};

export type WorkspaceAccess =
  | { status: "anonymous" }
  | { status: "auth_unavailable" }
  | { status: "email_unverified"; email: string }
  | { status: "not_member"; email: string }
  | { status: "workspace_missing"; email: string }
  | { status: "allowed"; user: CurrentWorkspaceUser };

export function canManageWorkspace(user: CurrentWorkspaceUser | null): boolean {
  return user?.role === "owner" || user?.role === "admin";
}

export function canEditReports(user: CurrentWorkspaceUser | null): boolean {
  return Boolean(user && user.role !== "viewer");
}

export type AuthSessionUser = {
  email?: string | null;
  emailVerified?: boolean | null;
  name?: string | null;
  image?: string | null;
};

/**
 * Reads the Neon Auth session. A failing auth service is NOT the same as a
 * signed-out user: transient upstream errors must never log people out.
 */
export async function currentWorkspaceAccess(): Promise<WorkspaceAccess> {
  let authUser: AuthSessionUser | undefined;
  try {
    const { data: session, error } = await auth.getSession();
    if (error && (error.status === undefined || error.status >= 500 || error.status === 429)) {
      return { status: "auth_unavailable" };
    }
    authUser = (session?.user ?? undefined) as AuthSessionUser | undefined;
  } catch (error) {
    console.error("Neon Auth getSession failed", error instanceof Error ? error.message : "unknown");
    return { status: "auth_unavailable" };
  }
  return resolveWorkspaceAccess(authUser);
}

export async function resolveWorkspaceAccess(authUser: AuthSessionUser | null | undefined): Promise<WorkspaceAccess> {
  const email = authUser?.email?.trim().toLocaleLowerCase("en-US");
  if (!authUser || !email) return { status: "anonymous" };
  // Neon Auth / Better Auth email verification is mandatory for private reports.
  // Fail closed if the provider stops supplying the verified flag.
  if ((authUser as { emailVerified?: boolean }).emailVerified !== true) {
    return { status: "email_unverified", email };
  }

  const fallbackName = email.split("@")[0] || "Zvedeno user";
  const { db, pool } = createDatabase();
  try {
    const workspaceSlug = process.env.DEFAULT_WORKSPACE_SLUG ?? "personal";
    const [workspace] = await db
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.slug, workspaceSlug))
      .limit(1);
    if (!workspace) return { status: "workspace_missing", email };

    const [membershipSummary] = await db
      .select({ total: count() })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspace.id));
    const workspaceHasMembers = Number(membershipSummary?.total ?? 0) > 0;

    let [appUser] = await db
      .select({ id: users.id, email: users.email, name: users.name, imageUrl: users.imageUrl })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!appUser) {
      if (workspaceHasMembers) return { status: "not_member", email };
      [appUser] = await db
        .insert(users)
        .values({
          email,
          name: authUser.name ?? fallbackName,
          imageUrl: authUser.image ?? null
        })
        .returning({ id: users.id, email: users.email, name: users.name, imageUrl: users.imageUrl });
    } else {
      const nextName = authUser.name ?? appUser.name;
      const nextImage = authUser.image ?? appUser.imageUrl;
      if (nextName !== appUser.name || nextImage !== appUser.imageUrl) {
        await db
          .update(users)
          .set({ name: nextName, imageUrl: nextImage, updatedAt: new Date() })
          .where(eq(users.id, appUser.id));
        appUser = { ...appUser, name: nextName, imageUrl: nextImage };
      }
    }

    if (!appUser) return { status: "not_member", email };

    let [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, appUser.id)))
      .limit(1);

    if (!membership) {
      if (workspaceHasMembers) return { status: "not_member", email };
      [membership] = await db
        .insert(workspaceMembers)
        .values({ workspaceId: workspace.id, userId: appUser.id, role: "owner" })
        .returning({ role: workspaceMembers.role });
    }

    if (!membership) return { status: "not_member", email };

    return {
      status: "allowed",
      user: {
        ...appUser,
        role: membership.role,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspaceSlug: workspace.slug
      }
    };
  } finally {
    await pool.end();
  }
}

export async function currentWorkspaceUser(): Promise<CurrentWorkspaceUser | null> {
  const access = await currentWorkspaceAccess();
  return access.status === "allowed" ? access.user : null;
}
