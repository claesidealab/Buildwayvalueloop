import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { getJob } from "@/server/ai-jobs";
import { NotFoundError } from "@/server/repo";

/** GET: status and result of a Claude job the caller started in this workspace. */
export async function GET(_req: Request, ctx: { params: Promise<{ ws: string; id: string }> }) {
  return handle(async () => {
    const { ws, id } = await ctx.params;
    const { db, user, access } = await guard(ws, "workspace.read");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundError("Job not found");
    return NextResponse.json(await getJob(db, access.workspaceId, user.id, id));
  });
}
