import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { saveMaterial } from "@/server/strategy-repo";
import { materialSchema } from "@/server/strategy-schema";

/** PUT { material }: saves the process documentation pasted for the flow. Needs strategy.edit. */
export async function PUT(req: Request, ctx: { params: Promise<{ ws: string; flowId: string }> }) {
  return handle(async () => {
    const { ws, flowId } = await ctx.params;
    const { db, user } = await guard(ws, "strategy.edit");
    const { material } = materialSchema.parse(await req.json());
    return NextResponse.json(await saveMaterial(db, ws, flowId, material, user.id));
  });
}
