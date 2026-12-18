import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { getStrategy } from "@/server/strategy-repo";
import { discoverSchema } from "@/server/strategy-schema";
import { assertAiConfigured } from "@/server/discovery";
import { createJob, originOf, pruneJobs, startJob } from "@/server/ai-jobs";

/**
 * POST { text }: starts a Claude job that suggests flows from a description, interview notes or
 * documents. Answers { job }; poll GET /ai-jobs/:job for { flows }. Nothing is saved; people add
 * the suggestions they agree with. Needs strategy.edit.
 */
export async function POST(req: Request, ctx: { params: Promise<{ ws: string }> }) {
  return handle(async () => {
    const { ws } = await ctx.params;
    const { db, user, access } = await guard(ws, "strategy.edit");
    const { text } = discoverSchema.parse(await req.json());
    const { plan } = await getStrategy(db, ws);
    assertAiConfigured("AI discovery");
    await pruneJobs(db);
    const job = await createJob(db, access.workspaceId, user.id, { kind: "discover", text, existingNames: plan.flows.map((f) => f.name) });
    await startJob(db, job, originOf(req));
    return NextResponse.json({ job });
  });
}
