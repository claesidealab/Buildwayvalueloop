/**
 * Netlify background function: runs one Claude job (see src/server/ai-jobs.ts).
 * The "-background" suffix makes Netlify answer 202 at once and let it run for up to 15 minutes.
 * It takes only a job id; a job runs once, so calling it again does nothing.
 */
import { getDb } from "../../src/server/db";
import { runJob } from "../../src/server/ai-jobs";

export default async (req: Request) => {
  const { id } = (await req.json().catch(() => ({}))) as { id?: unknown };
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return;
  await runJob(await getDb(), id);
};
