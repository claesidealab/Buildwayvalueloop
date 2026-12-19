import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { applyAssessment } from "@/server/strategy-repo";

/** POST: sets the flow's ratings and decision from its assessment, computed on the server. Needs strategy.edit. */
export async function POST(_req: Request, ctx: { params: Promise<{ ws: string; flowId: string }> }) {
  return handle(async () => {
    const { ws, flowId } = await ctx.params;
    const { db, user } = await guard(ws, "strategy.edit");
    return NextResponse.json(await applyAssessment(db, ws, flowId, user.id));
  });
}
