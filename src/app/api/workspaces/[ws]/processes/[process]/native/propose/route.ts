import { NextResponse } from "next/server";
import { guard, handle, nativeProposeSchema } from "@/server/http";
import { getWorkspaceState, NotFoundError } from "@/server/repo";
import { assertProposable } from "@/server/native-propose";
import { createJob, originOf, pruneJobs, startJob } from "@/server/ai-jobs";

/**
 * POST { notes }: starts a Claude job that proposes an AI-native design from the mapped process.
 * Answers { job }; poll GET /ai-jobs/:job for { design }. Nothing is saved. Needs design.edit.
 */
export async function POST(req: Request, ctx: { params: Promise<{ ws: string; process: string }> }) {
  return handle(async () => {
    const { ws, process } = await ctx.params;
    const { db, user, access } = await guard(ws, "design.edit");
    const { notes } = nativeProposeSchema.parse(await req.json());
    const p = (await getWorkspaceState(db, ws)).processes.find((x) => x.id === process);
    if (!p) throw new NotFoundError(`Process ${process} not found`);
    const proc = { name: p.name, unit: p.unit, steps: p.steps, edges: p.edges, assumptions: p.assumptions };
    assertProposable(proc);
    await pruneJobs(db);
    const job = await createJob(db, access.workspaceId, user.id, { kind: "native", process: proc, notes });
    await startJob(db, job, originOf(req));
    return NextResponse.json({ job });
  });
}
