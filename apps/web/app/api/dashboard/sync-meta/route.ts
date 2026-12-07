import { NextRequest, NextResponse } from "next/server";
import { LOOQME_PROJECTS } from "@zvedeno/classification";
import { createDatabase } from "@zvedeno/database";
import { syncMetaData } from "@zvedeno/sync-engine";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";

export const maxDuration = 300;

const ALLOWED = new Set(LOOQME_PROJECTS.map((direction) => direction.slug));

export async function POST(request:NextRequest){
  const actor=await currentWorkspaceUser();
  if(!actor || !canManageWorkspace(actor)){
    return NextResponse.json({error:"forbidden"},{status:403});
  }
  const form=await request.formData();
  const slugs=Array.from(new Set(String(form.get("projects")||"")
    .split(",").filter(slug=>ALLOWED.has(slug))));
  if(slugs.length<1)return NextResponse.json({error:"No directions selected"},{status:400});

  const {pool}=createDatabase();
  const target=new URL("/dashboard",process.env.APP_URL??request.nextUrl.origin);
  target.searchParams.set("projects",slugs.join(","));
  try {
    const rows=await pool.query<{id:string;slug:string}>(
      "SELECT id,slug FROM projects WHERE workspace_id=$1 AND slug=ANY($2::text[]) AND archived=false",
      [actor.workspaceId,slugs]
    );
    if(rows.rows.length!==slugs.length){
      return NextResponse.json({error:"Project unavailable in current workspace"},{status:403});
    }
    // One sync call for all selected directions: the shared ad account is read once.
    const result=await syncMetaData({projectIds:rows.rows.map(r=>r.id)});
    const updated=result.insights, failed=result.errors;
    target.searchParams.set("metaSynced",failed?"partial":"ok");
    target.searchParams.set("metaRows",String(updated));
  } catch(error){
    console.error("Combined LOOQME Meta refresh failed",error instanceof Error?error.message:"unknown");
    target.searchParams.set("metaSynced","error");
  } finally {await pool.end();}
  return NextResponse.redirect(target,303);
}
