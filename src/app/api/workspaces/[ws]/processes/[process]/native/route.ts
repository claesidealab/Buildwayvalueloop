import { guard, handle, nativeDesignSchema, stateResponse } from "@/server/http";
import { deleteNativeDesign, saveNativeDesign } from "@/server/repo";

/** PUT NativeDesign: save the AI-native design for the process. Needs design.edit. */
export async function PUT(req: Request, ctx: { params: Promise<{ ws: string; process: string }> }) {
  return handle(async () => {
    const { ws, process } = await ctx.params;
    const { db, user, access } = await guard(ws, "design.edit");
    const design = nativeDesignSchema.parse(await req.json());
    await saveNativeDesign(db, ws, process, design, user.id);
    return stateResponse(db, user, access);
  });
}

/** DELETE: discard the AI-native design. Needs design.edit. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ ws: string; process: string }> }) {
  return handle(async () => {
    const { ws, process } = await ctx.params;
    const { db, user, access } = await guard(ws, "design.edit");
    await deleteNativeDesign(db, ws, process, user.id);
    return stateResponse(db, user, access);
  });
}
