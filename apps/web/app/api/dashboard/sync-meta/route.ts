import { NextRequest, NextResponse } from "next/server";
import { createDatabase } from "@zvedeno/database";
import { syncMetaData } from "@zvedeno/sync-engine";
import { canManageWorkspace, currentWorkspaceUser } from "../../../../lib/auth/workspace-user";

export const maxDuration = 300;

const ALLOWED = new Set(["looqme-getbuzz", "looqme-hub", "looqme-reports", "looqme-think"]);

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
    let failed=0, updated=0;
    // Refresh ONLY the requested directions; another client's workspace and
    // archived reports cannot be modified via this action.
    for(const slug of slugs){
      const project=rows.rows.find(r=>r.slug===slug);
      if(!project)continue;
      const result=await syncMetaData({projectId:project.id});
      updated+=result.insights;
      failed+=result.errors;
    }
    target.searchParams.set("metaSynced",failed?"partial":"ok");
    target.searchParams.set("metaRows",String(updated));
  } catch(error){
    console.error("Combined LOOQME Meta refresh failed",error instanceof Error?error.message:"unknown");
    target.searchParams.set("metaSynced","error");
  } finally {await pool.end();}
  return NextResponse.redirect(target,303);
}
