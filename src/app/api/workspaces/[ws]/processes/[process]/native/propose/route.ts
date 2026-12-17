import { NextResponse } from "next/server";
import { guard, handle, nativeProposeSchema } from "@/server/http";
import { getWorkspaceState, NotFoundError } from "@/server/repo";
import { proposeNative } from "@/server/native-propose";

export const maxDuration = 300;

/** POST { notes }: Claude proposes an AI-native design from the mapped process. Nothing is saved. Needs design.edit. */
export async function POST(req: Request, ctx: { params: Promise<{ ws: string; process: string }> }) {
  return handle(async () => {
    const { ws, process } = await ctx.params;
    const { db } = await guard(ws, "design.edit");
    const { notes } = nativeProposeSchema.parse(await req.json());
    const p = (await getWorkspaceState(db, ws)).processes.find((x) => x.id === process);
    if (!p) throw new NotFoundError(`Process ${process} not found`);
    return NextResponse.json({ design: await proposeNative({ name: p.name, unit: p.unit, steps: p.steps, edges: p.edges, assumptions: p.assumptions }, notes) });
  });
}
