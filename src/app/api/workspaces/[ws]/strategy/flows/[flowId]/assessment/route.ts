import { NextResponse } from "next/server";
import { guard, handle } from "@/server/http";
import { getAssessment, saveAnswers } from "@/server/strategy-repo";
import { answersSchema } from "@/server/strategy-schema";

/** GET: the flow's assessment: documents, everyone's answers, scores computed on the server, Claude's analysis. */
export async function GET(_req: Request, ctx: { params: Promise<{ ws: string; flowId: string }> }) {
  return handle(async () => {
    const { ws, flowId } = await ctx.params;
    const { db, user } = await guard(ws, "workspace.read");
    return NextResponse.json(await getAssessment(db, ws, flowId, user.id));
  });
}

/** PUT { role, answers }: saves the signed-in person's interview answers. Every role may answer. */
export async function PUT(req: Request, ctx: { params: Promise<{ ws: string; flowId: string }> }) {
  return handle(async () => {
    const { ws, flowId } = await ctx.params;
    const { db, user } = await guard(ws, "assessment.answer");
    const body = answersSchema.parse(await req.json());
    return NextResponse.json(await saveAnswers(db, ws, flowId, user.id, body));
  });
}
