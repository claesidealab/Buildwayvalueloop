import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "./db";
import { createTestDb } from "./test-db";
import { aiJobs, workspaces } from "./db/schema";
import { ensureAdvisor, EXAMPLE_WORKSPACE as WS, NotFoundError, seedExample } from "./repo";
import { createJob, getJob, originOf, pruneJobs, runJob, startJob, type AiJobInput } from "./ai-jobs";
import { DiscoveryUnavailableError } from "./discovery";

let db: DB;
let user: string;
let wsId: string;
const input: AiJobInput = { kind: "draft", text: "Invoices arrive by email.", processName: "Invoices" };

beforeEach(async () => {
  db = await createTestDb();
  await seedExample(db);
  user = await ensureAdvisor(db);
  [{ id: wsId }] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, WS));
});

describe("AI jobs", () => {
  it("runs a job once and returns its result to the person who started it", async () => {
    const id = await createJob(db, wsId, user, input);
    expect((await getJob(db, wsId, user, id)).status).toBe("pending");
    let calls = 0;
    const run = async (i: AiJobInput) => { calls++; return { echo: i.kind }; };
    await runJob(db, id, run);
    await runJob(db, id, run);
    expect(calls).toBe(1);
    expect(await getJob(db, wsId, user, id)).toEqual({ id, kind: "draft", status: "done", result: { echo: "draft" }, error: null });
  });

  it("hides jobs from other people and other workspaces", async () => {
    const id = await createJob(db, wsId, user, input);
    const [{ id: other }] = await db.insert(workspaces).values({ slug: "other", name: "Other" }).returning();
    await expect(getJob(db, other, user, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getJob(db, wsId, "00000000-0000-0000-0000-000000000000", id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("stores Claude's readable errors and hides unexpected ones", async () => {
    const a = await createJob(db, wsId, user, input);
    await runJob(db, a, async () => { throw new DiscoveryUnavailableError("Not set up. Add an ANTHROPIC_API_KEY."); });
    expect(await getJob(db, wsId, user, a)).toMatchObject({ status: "failed", error: "Not set up. Add an ANTHROPIC_API_KEY.", result: null });
    const b = await createJob(db, wsId, user, input);
    const log = console.error; console.error = () => {};
    await runJob(db, b, async () => { throw new Error("connection string with secrets"); });
    console.error = log;
    expect((await getJob(db, wsId, user, b)).error).toMatch(/Something went wrong/);
  });

  it("reports a job stopped by the host as failed after a while, and prunes old jobs", async () => {
    const id = await createJob(db, wsId, user, input);
    await db.update(aiJobs).set({ status: "running", createdAt: new Date(Date.now() - 20 * 60_000) }).where(eq(aiJobs.id, id));
    expect(await getJob(db, wsId, user, id)).toMatchObject({ status: "failed", error: expect.stringMatching(/too long/) });
    await db.update(aiJobs).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(aiJobs.id, id));
    await pruneJobs(db);
    expect(await db.select().from(aiJobs)).toHaveLength(0);
  });

  it("hands the job to the background function, or runs it here when there is none", async () => {
    const sent: string[] = [];
    const a = await createJob(db, wsId, user, input);
    await startJob(db, a, "https://site.example", (async (url: string) => { sent.push(url); return new Response(null, { status: 202 }); }) as typeof fetch, true);
    expect(sent).toEqual(["https://site.example/.netlify/functions/ai-job-background"]);
    expect((await getJob(db, wsId, user, a)).status).toBe("pending");

    const b = await createJob(db, wsId, user, input);
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    const tok = process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_AUTH_TOKEN;
    await startJob(db, b, "http://localhost:3000", (async () => new Response("not found", { status: 404 })) as typeof fetch, false);
    if (key) process.env.ANTHROPIC_API_KEY = key;
    if (tok) process.env.ANTHROPIC_AUTH_TOKEN = tok;
    // Ran here: without a key the draft fails with the readable message.
    expect(await getJob(db, wsId, user, b)).toMatchObject({ status: "failed", error: expect.stringMatching(/ANTHROPIC_API_KEY/) });
  });

  it("never runs a job inside the request when hosted, and says what the background function answered", async () => {
    const log = console.error; console.error = () => {};
    const a = await createJob(db, wsId, user, input);
    await startJob(db, a, "https://site.example", (async () => new Response("not found", { status: 404 })) as typeof fetch, true);
    expect(await getJob(db, wsId, user, a)).toMatchObject({ status: "failed", error: expect.stringMatching(/answered 404: not deployed/) });
    const b = await createJob(db, wsId, user, input);
    await startJob(db, b, "https://site.example", (async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); }) as typeof fetch, true);
    console.error = log;
    expect(await getJob(db, wsId, user, b)).toMatchObject({ status: "failed", error: expect.stringMatching(/plan/) });
  });

  it("uses the address the caller reached, behind a proxy too", () => {
    expect(originOf(new Request("http://internal:3000/api/x", { headers: { "x-forwarded-host": "site.netlify.app", "x-forwarded-proto": "https" } }))).toBe("https://site.netlify.app");
    expect(originOf(new Request("http://localhost:3141/api/x"))).toBe("http://localhost:3141");
  });
});
