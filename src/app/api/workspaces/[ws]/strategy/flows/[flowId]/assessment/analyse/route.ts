import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { assessmentInput } from "@/server/strategy-repo";
import { assertAssessable } from "@/server/assess-flow";
import { createJob, originOf, pruneJobs, startJob } from "@/server/ai-jobs";

/**
 * POST: starts a Claude job that reads the flow's documents and answers. Answers { job }; poll
 * GET /ai-jobs/:job for { analysis }, which is also saved with the flow. Needs strategy.edit.
 */
export async function POST(req: Request, ctx: { params: Promise<{ ws: string; flowId: string }> }) {
  return handle(async () => {
    const { ws, flowId } = await ctx.params;
    const { db, user, access } = await guard(ws, "strategy.edit");
    const assessment = await assessmentInput(db, ws, flowId);
    assertAssessable(assessment);
    await pruneJobs(db);
    const job = await createJob(db, access.workspaceId, user.id, { kind: "assess", flowId, assessment });
    await startJob(db, job, originOf(req));
    return NextResponse.json({ job });
  });
}
