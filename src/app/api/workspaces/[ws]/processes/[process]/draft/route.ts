import { NextResponse } from "next/server";
import { draftRequestSchema, guard, handle } from "@/server/http";
import { getWorkspaceState, NotFoundError } from "@/server/repo";
import { assertAiConfigured } from "@/server/discovery";
import { createJob, originOf, pruneJobs, startJob } from "@/server/ai-jobs";

/**
 * POST { text }: starts a Claude job that drafts today's process from SOPs or notes.
 * Answers { job }; poll GET /ai-jobs/:job for { draft }. Nothing is saved. Needs design.edit.
 */
export async function POST(req: Request, ctx: { params: Promise<{ ws: string; process: string }> }) {
  return handle(async () => {
    const { ws, process } = await ctx.params;
    const { db, user, access } = await guard(ws, "design.edit");
    const { text } = draftRequestSchema.parse(await req.json());
    const p = (await getWorkspaceState(db, ws)).processes.find((x) => x.id === process);
    if (!p) throw new NotFoundError(`Process ${process} not found`);
    assertAiConfigured("Drafting with AI");
    await pruneJobs(db);
    const job = await createJob(db, access.workspaceId, user.id, { kind: "draft", text, processName: p.name });
    await startJob(db, job, originOf(req));
    return NextResponse.json({ job });
  });
}
