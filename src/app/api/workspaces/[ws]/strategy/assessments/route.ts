import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { listAssessments } from "@/server/strategy-repo";

/** GET: per flow, how many people answered its assessment and what it recommends. */
export async function GET(_req: Request, ctx: { params: Promise<{ ws: string }> }) {
  return handle(async () => {
    const { ws } = await ctx.params;
    const { db } = await guard(ws, "workspace.read");
    return NextResponse.json({ assessments: await listAssessments(db, ws) });
  });
}
