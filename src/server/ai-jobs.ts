/**
 * Claude jobs that outlast a web request.
 *
 * A proposal, draft, discovery or flow analysis can take a minute or more, longer than hosts let a web
 * request run (Netlify stops ordinary functions after a few seconds). So the request saves a
 * job and starts it, and the page polls GET /api/workspaces/:ws/ai-jobs/:id until it's done.
 *
 * Starting: the job is handed to the background function `netlify/functions/ai-job-background.mts`,
 * which Netlify answers with 202 at once and runs for up to 15 minutes. Where there is no
 * background function (local development answers 404), the job runs before the request
 * returns, which is fine without a host time limit. AI_JOBS_BACKGROUND=false skips the attempt.
 *
 * Only the person who started a job can read it, and only within its workspace.
 */
import { and, eq, lt } from "drizzle-orm";
import type { DB } from "./db";
import { aiJobs } from "./db/schema";
import { DiscoveryDeclinedError, DiscoveryUnavailableError, discoverFlows } from "./discovery";
import { draftMap } from "./process-draft";
import { proposeNative, type ProcessForProposal } from "./native-propose";
import { NotFoundError } from "./repo";
import { analyseFlow, type AssessInput } from "./assess-flow";
import { saveAnalysis } from "./strategy-repo";
import type { FlowAnalysis } from "@/domain/assessment";

export type AiJobInput =
  | { kind: "native"; process: ProcessForProposal; notes: string }
  | { kind: "draft"; text: string; processName: string }
  | { kind: "discover"; text: string; existingNames: string[] }
  | { kind: "assess"; flowId: string; assessment: AssessInput };

export type AiJobStatus = "pending" | "running" | "done" | "failed";

export interface AiJobView { id: string; kind: AiJobInput["kind"]; status: AiJobStatus; result: unknown; error: string | null }

/** Jobs still running after this long are reported as failed (the function was stopped). */
const STALE_MINUTES = 16;

export type Runner = (input: AiJobInput) => Promise<unknown>;

export const runInput: Runner = async (input) => {
  switch (input.kind) {
    case "native": return { design: await proposeNative(input.process, input.notes) };
    case "draft": return { draft: await draftMap(input.text, input.processName) };
    case "discover": return { flows: await discoverFlows(input.text, input.existingNames) };
    case "assess": return { analysis: await analyseFlow(input.assessment) };
  }
};

export async function createJob(db: DB, workspaceId: string, userId: string, input: AiJobInput): Promise<string> {
  const [row] = await db.insert(aiJobs).values({ workspaceId, kind: input.kind, input, createdBy: userId }).returning({ id: aiJobs.id });
  return row.id;
}

/** Runs a pending job once: claims it, runs Claude, stores the result or a readable error. */
export async function runJob(db: DB, id: string, run: Runner = runInput): Promise<void> {
  const [job] = await db.update(aiJobs).set({ status: "running" }).where(and(eq(aiJobs.id, id), eq(aiJobs.status, "pending"))).returning();
  if (!job) return; // already claimed, finished or unknown
  try {
    const input = job.input as AiJobInput;
    const result = await run(input);
    // An analysis is kept with the flow, so it's there for everyone and after the page is closed.
    if (input.kind === "assess") await saveAnalysis(db, job.workspaceId, input.flowId, (result as { analysis: FlowAnalysis }).analysis);
    await db.update(aiJobs).set({ status: "done", result, finishedAt: new Date() }).where(eq(aiJobs.id, id));
  } catch (e) {
    const readable = e instanceof DiscoveryUnavailableError || e instanceof DiscoveryDeclinedError;
    if (!readable) console.error("AI job failed", id, e);
    await db.update(aiJobs).set({ status: "failed", error: readable ? (e as Error).message : "Something went wrong while Claude was working. Please try again.", finishedAt: new Date() })
      .where(eq(aiJobs.id, id));
  }
}

/** True on a hosted serverless platform (Netlify runs functions on AWS Lambda), where a request can't run long. */
export const isHosted = () => !!(process.env.NETLIFY || process.env.SITE_ID || process.env.AWS_LAMBDA_FUNCTION_NAME);

/**
 * Starts a job: hands it to the background function. Locally, where there is none, runs it now.
 * When hosted, never runs it inside the request (the host would cut it off): if the background
 * function doesn't accept the job, the job fails with a message saying what it answered.
 * `origin` is the site's own address, e.g. https://example.netlify.app.
 */
export async function startJob(db: DB, id: string, origin: string, fetcher: typeof fetch = fetch, hosted = isHosted()): Promise<void> {
  const fail = (why: string) => db.update(aiJobs).set({ status: "failed", error: why, finishedAt: new Date() }).where(and(eq(aiJobs.id, id), eq(aiJobs.status, "pending")));
  if (process.env.AI_JOBS_BACKGROUND !== "false") {
    try {
      const res = await fetcher(`${origin}/.netlify/functions/ai-job-background`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(5000),
      });
      if (res.status === 202) return;
      if (hosted) {
        console.error("Background function answered", res.status);
        await fail(`Claude's background worker didn't start (it answered ${res.status}${res.status === 404 ? ": not deployed" : res.status === 200 ? ": it ran as an ordinary function, so background functions may not be available on this Netlify plan" : ""}).`);
        return;
      }
    } catch (e) {
      if (hosted) {
        console.error("Couldn't reach the background function", e);
        await fail(`Claude's background worker couldn't be reached (${(e as Error).name === "TimeoutError" ? "no answer within 5 seconds, so it probably ran as an ordinary function: background functions may not be available on this Netlify plan" : (e as Error).message}).`);
        return;
      }
    }
  }
  await runJob(db, id);
}

export async function getJob(db: DB, workspaceId: string, userId: string, id: string): Promise<AiJobView> {
  const [job] = await db.select().from(aiJobs).where(and(eq(aiJobs.id, id), eq(aiJobs.workspaceId, workspaceId), eq(aiJobs.createdBy, userId)));
  if (!job) throw new NotFoundError("Job not found");
  const stale = (job.status === "running" || job.status === "pending") && job.createdAt.getTime() < Date.now() - STALE_MINUTES * 60_000;
  if (stale) {
    await db.update(aiJobs).set({ status: "failed", error: "Claude took too long. Please try again.", finishedAt: new Date() }).where(eq(aiJobs.id, id));
    return { id, kind: job.kind as AiJobView["kind"], status: "failed", result: null, error: "Claude took too long. Please try again." };
  }
  return { id, kind: job.kind as AiJobView["kind"], status: job.status as AiJobStatus, result: job.status === "done" ? job.result : null, error: job.error };
}

/** Removes finished jobs older than a day; called now and then when a job is created. */
export async function pruneJobs(db: DB): Promise<void> {
  await db.delete(aiJobs).where(lt(aiJobs.createdAt, new Date(Date.now() - 24 * 3600_000)));
}

/** The site's own address as the caller reached it (behind Netlify's proxy too). */
export function originOf(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
