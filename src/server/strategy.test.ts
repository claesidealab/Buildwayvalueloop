import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "./db";
import { createTestDb } from "./test-db";
import { workspaces } from "./db/schema";
import { ConflictError, ensureAdvisor, EXAMPLE_WORKSPACE as WS, getWorkspaceState, listActivity, NotFoundError, seedExample } from "./repo";
import { createProcessFromFlow, getStrategy, recordDecision, saveStrategy } from "./strategy-repo";
import { buildUserMessage, discoverFlows, toSuggestedFlows, type DiscoveryClient, type Suggestions } from "./discovery";
import { planSchema } from "./strategy-schema";
import { customerService } from "@/templates";
import { proposeNative, toNativeDesign, type Proposal } from "./native-propose";
import { describe as d2 } from "vitest";

d2("gate checks in saved plans", () => {
  it("accepts a measurable gate and rejects a malformed one", () => {
    const p = examplePlan();
    const g = p.scenarios[0].gates[0] ?? { id: "g", period: "2027-H2", criterion: "x", status: "open" as const };
    const withCheck = { ...p, scenarios: [{ ...p.scenarios[0], gates: [{ ...g, check: { processId: "customer-service", metric: "value_vs_plan", op: "gte", target: 80 } }] }] };
    expect(planSchema.safeParse(withCheck).success).toBe(true);
    const bad = { ...p, scenarios: [{ ...p.scenarios[0], gates: [{ ...g, check: { processId: "customer-service", metric: "value_vs_plan", op: "about", target: 80 } }] }] };
    expect(planSchema.safeParse(bad).success).toBe(false);
  });
});
import { examplePlan } from "@/templates/strategy-example";

let db: DB;
let advisor: string;

beforeEach(async () => {
  db = await createTestDb();
  await seedExample(db);
  advisor = await ensureAdvisor(db);
});

describe("strategy storage", () => {
  it("starts the example workspace from the example plan, and others from an empty plan", async () => {
    const { plan, version } = await getStrategy(db, WS);
    expect(version).toBe(1);
    expect(plan.isExample).toBe(true);
    expect(plan.scenarios.map((s) => s.id)).toEqual(["ai-added", "conservative", "base", "ambitious"]);
    expect(plan.currency).toBe("SEK");

    await db.insert(workspaces).values({ slug: "real", name: "Real AB" });
    const empty = await getStrategy(db, "real");
    expect(empty.plan.flows).toEqual([]);
    expect(empty.plan.ambition).toHaveLength(5);
  });

  it("saves with a version check and rejects stale saves", async () => {
    const { plan, version } = await getStrategy(db, WS);
    const saved = await saveStrategy(db, WS, { ...plan, currency: "EUR" }, version, advisor);
    expect(saved.version).toBe(2);
    expect((await getStrategy(db, WS)).plan.currency).toBe("EUR");
    await expect(saveStrategy(db, WS, { ...plan, currency: "NOK" }, version, advisor)).rejects.toBeInstanceOf(ConflictError);
  });

  it("keeps decisions append-only: a save can't remove them", async () => {
    await recordDecision(db, WS, { kind: "scenario", attendees: "CEO, CFO", text: "We plan on the base scenario." }, advisor);
    const { plan, version } = await getStrategy(db, WS);
    expect(plan.decisions).toHaveLength(1);
    expect(plan.decisions[0]).toMatchObject({ kind: "scenario", attendees: "CEO, CFO", recordedBy: "Buildway advisor" });
    await saveStrategy(db, WS, { ...plan, decisions: [] }, version, advisor);
    expect((await getStrategy(db, WS)).plan.decisions).toHaveLength(1);
    expect((await listActivity(db, WS))[0].action).toBe("strategy.decision");
  });

  it("creates an empty, mappable process for a flow and links it", async () => {
    const { processId, stored } = await createProcessFromFlow(db, WS, "order-to-cash", advisor);
    expect(processId).toBe("order-to-cash");
    expect(stored.plan.flows.find((f) => f.id === "order-to-cash")?.processId).toBe("order-to-cash");
    const p = (await getWorkspaceState(db, WS)).processes.find((x) => x.id === processId)!;
    expect(p).toMatchObject({ name: "Order to cash", stage: "find", hasDraft: true });
    expect(p.steps).toEqual([]);
    await expect(createProcessFromFlow(db, WS, "order-to-cash", advisor)).rejects.toBeInstanceOf(ConflictError);
    await expect(createProcessFromFlow(db, WS, "nope", advisor)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("accepts the example plan in its own validation schema", () => {
    expect(planSchema.safeParse(examplePlan()).success).toBe(true);
  });
});

describe("AI discovery", () => {
  const answer: Suggestions = {
    flows: [
      { name: "Order to Cash", area: "Sales, Finance", description: "Order to payment.", owner: "CFO", isNew: false, scores: { value: "high", evidence: "medium", waiting: "high", volume: "high" }, rationale: "Orders are retyped." },
      { name: "Supplier onboarding", area: "Procurement", description: "New supplier to first order.", owner: "Head of Procurement", isNew: false, scores: { value: "low", evidence: "low", waiting: "medium", volume: "low" }, rationale: "Few cases." },
    ],
  };

  it("adds the suggested decision and flags duplicates of existing flows", () => {
    const out = toSuggestedFlows(answer, ["Order to cash", "Request to resolution"]);
    expect(out[0]).toMatchObject({ decision: "redesign", duplicateOf: "Order to cash" });
    expect(out[1]).toMatchObject({ decision: "leave", duplicateOf: null });
  });

  it("sends the material and the known flows, and returns parsed suggestions", async () => {
    let sent: { model: string; system?: unknown; messages: Array<{ content: unknown }> } | null = null;
    const fake = { beta: { messages: { parse: async (params: never) => { sent = params; return { stop_reason: "end_turn", parsed_output: answer }; } } } } as unknown as DiscoveryClient;
    const out = await discoverFlows("We are a services company with long order handling times.", ["Request to resolution"], fake);
    expect(out).toHaveLength(2);
    expect(sent!.model).toBe("claude-opus-5-5");
    expect(String(sent!.messages[0].content)).toContain("Request to resolution");
    expect(buildUserMessage("x", [])).toBe("<material>\nx\n</material>");
  });

  it("explains a refusal instead of returning nothing", async () => {
    const fake = { beta: { messages: { parse: async () => ({ stop_reason: "refusal", parsed_output: null }) } } } as unknown as DiscoveryClient;
    await expect(discoverFlows("Some text about the company and its processes.", [], fake)).rejects.toThrow(/declined/);
  });
});

import { draftMap, toMapDraft, type Draft } from "./process-draft";

describe("AI-drafted as-is map", () => {
  const fit = { volume: "high", ruleBased: "medium", dataReady: "medium", errorRisk: "low" } as const;
  const answer: Draft = {
    unit: " invoice ",
    steps: [
      { name: "Receive invoice", description: "Arrives by email.", minutesPerCase: 1, caseShare: 100, fit, note: "" },
      { name: "Check", description: "Match to order.", minutesPerCase: 5000, caseShare: 140, fit, note: "Estimate" },
      { name: "Approve", description: "Manager approves.", minutesPerCase: 2, caseShare: 30, fit, note: "" },
    ],
    branches: [{ from: 0, to: 2 }, { from: 1, to: 1 }, { from: 0, to: 9 }],
  };

  it("cleans the draft and adds the sequence plus valid branches", () => {
    const d = toMapDraft(answer);
    expect(d.unit).toBe("invoice");
    expect(d.steps[1]).toMatchObject({ minutesPerCase: 1440, caseShare: 100 });
    expect(d.edges).toEqual([[0, 1], [1, 2], [0, 2]]);
  });

  it("calls Claude with the material and returns the cleaned draft", async () => {
    let sent: { model: string; messages: Array<{ content: unknown }> } | undefined;
    const fake = { beta: { messages: { parse: async (params: never) => { sent = params; return { stop_reason: "end_turn", parsed_output: answer }; } } } } as unknown as DiscoveryClient;
    const d = await draftMap("Invoices arrive by email and are checked against the order.", "Invoice handling", fake);
    expect(d.steps).toHaveLength(3);
    expect(sent!.model).toBe("claude-opus-5-5");
    expect(String(sent!.messages[0].content)).toContain("Invoice handling");
  });

  it("explains how to turn it on without a key", async () => {
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    const tok = process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_AUTH_TOKEN;
    await expect(draftMap("x".repeat(50), "P")).rejects.toThrow(/ANTHROPIC_API_KEY/);
    if (key) process.env.ANTHROPIC_API_KEY = key;
    if (tok) process.env.ANTHROPIC_AUTH_TOKEN = tok;
  });
});

describe("AI-native proposal", () => {
  const answer: Proposal = {
    outcome: "Invoices are paid right, on time, without chasing.",
    measures: [{ label: "Paid on time", target: "98%" }],
    triggers: [{ id: "arrives", label: "Invoice arrives", next: ["Match"] }],
    decisions: [
      { id: "Match", question: "Does it match an order?", lane: "agent", level: 9, confidence: 30, limit: null, inputs: "Invoice, order", actsAloneWhen: "Exact match",
        handoverTo: "clerk", guardrails: "", output: "Matched invoice", caseShare: 100, aloneAtReference: 90, minutesIfManual: 4, errorRateAtReference: 0.5, errorCost: 200, order: 0, next: ["pay", "ghost"] },
      { id: "pay", question: "Pay", lane: "system", level: 4, confidence: 85, limit: null, inputs: "", actsAloneWhen: "", handoverTo: null, guardrails: "", output: "", caseShare: 90, aloneAtReference: 100, minutesIfManual: 1, errorRateAtReference: 0, errorCost: 0, order: 1, next: [] },
      { id: "clerk", question: "Clerk decides", lane: "human", level: 0, confidence: 85, limit: null, inputs: "", actsAloneWhen: "", handoverTo: null, guardrails: "", output: "", caseShare: 0, aloneAtReference: 0, minutesIfManual: 6, errorRateAtReference: 0, errorCost: 0, order: 1, next: ["pay"] },
    ],
    removed: ["Manual matching queue"],
  };
  const proc = { name: "Invoice handling", unit: "invoice", steps: customerService.steps, edges: [], assumptions: customerService.defaultAssumptions };

  it("cleans ids, ranges and links", () => {
    const d = toNativeDesign(answer);
    expect(d.decisions.map((x) => x.id)).toEqual(["match", "pay", "clerk"]);
    expect(d.decisions[0]).toMatchObject({ level: 4, confidence: 50, handoverTo: "clerk", next: ["pay"], x: 0 });
    expect(d.decisions[2].x).toBe(220);
    expect(d.triggers[0]).toMatchObject({ label: "Invoice arrives", next: ["match"] });
    expect(d.source).toBe("ai");
    expect(d.useForValueCase).toBe(false);
  });

  it("sends the mapped process to Claude and returns the cleaned design", async () => {
    let sent: { model: string; messages: Array<{ content: unknown }> } | undefined;
    const fake = { beta: { messages: { parse: async (params: never) => { sent = params; return { stop_reason: "end_turn", parsed_output: answer }; } } } } as unknown as DiscoveryClient;
    const d = await proposeNative(proc, "Focus on refunds", fake);
    expect(d.decisions).toHaveLength(3);
    expect(sent!.model).toBe("claude-opus-5-5");
    expect(String(sent!.messages[0].content)).toContain("Triage");
    expect(String(sent!.messages[0].content)).toContain("Focus on refunds");
  });

  it("needs a mapped process, and explains how to turn it on without a key", async () => {
    await expect(proposeNative({ ...proc, steps: [] }, "")).rejects.toThrow(/Map today/);
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    const tok = process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_AUTH_TOKEN;
    await expect(proposeNative(proc, "")).rejects.toThrow(/ANTHROPIC_API_KEY/);
    if (key) process.env.ANTHROPIC_API_KEY = key;
    if (tok) process.env.ANTHROPIC_AUTH_TOKEN = tok;
  });
});

import { applyAssessment, assessmentInput, getAssessment, listAssessments, saveAnalysis, saveAnswers, saveMaterial } from "./strategy-repo";
import { analyseFlow, assertAssessable, toAnalysis, type AssessInput } from "./assess-flow";
import { users as usersTable } from "./db/schema";
import { eq as eq2 } from "drizzle-orm";
import { createJob, runJob } from "./ai-jobs";

describe("flow assessments", () => {
  const FLOW = "request-to-resolution";
  const strong = {
    casesPerMonth: 5000, minutesPerCase: 12, delayCost: 2, leadTimeHours: 48, handovers: 2, rework: 1,
    standardShare: 1, rulesWritten: 1, workType: 2, dataDigital: 1, knowledge: 1, systemsAccess: 1,
    errorCost: 1, reversible: 0, regulated: 0, owner: 2, appetite: 1, frontline: 1, outcome: "Solved, and the customer knows",
  };

  it("keeps each person's answers, computes the result on the server and drops invalid answers", async () => {
    const [bo] = await db.insert(usersTable).values({ email: "bo@example.com", name: "Bo" }).returning();
    await saveAnswers(db, WS, FLOW, advisor, { role: "Process owner", answers: { ...strong, handovers: 9, junk: 3 } as never });
    const v = await saveAnswers(db, WS, FLOW, bo.id, { role: "Agent", answers: { ...strong, leadTimeHours: 6 } });
    expect(v.respondents.map((r) => r.name).sort()).toEqual(["Bo", "Buildway advisor"]);
    expect(v.mine?.role).toBe("Agent");
    expect(v.respondents.find((r) => r.userId === advisor)!.answers).not.toHaveProperty("junk");
    expect(v.respondents.find((r) => r.userId === advisor)!.answers).not.toHaveProperty("handovers");
    expect(v.result.respondents).toBe(2);
    expect(v.result.divergent.map((d) => d.id)).toContain("leadTimeHours");
    // Answering again replaces, not adds.
    const again = await saveAnswers(db, WS, FLOW, bo.id, { role: "Agent", answers: strong });
    expect(again.respondents).toHaveLength(2);
    expect((await listAssessments(db, WS))[FLOW]).toEqual({ respondents: 2, recommendation: "ai-native", coverage: 1, analysed: false });
    const acts = await listActivity(db, WS);
    expect(acts.filter((a) => a.action === "assessment.answered")).toHaveLength(2);
  });

  it("rejects unknown flows", async () => {
    await expect(saveAnswers(db, WS, "nope", advisor, { role: "", answers: {} })).rejects.toBeInstanceOf(NotFoundError);
    await expect(getAssessment(db, WS, "nope", advisor)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("applies the computed ratings and decision to the flow", async () => {
    await expect(applyAssessment(db, WS, FLOW, advisor)).rejects.toBeInstanceOf(ConflictError);
    await saveAnswers(db, WS, FLOW, advisor, { role: "Owner", answers: { ...strong, workType: 0 } });
    const before = (await getStrategy(db, WS)).version;
    const { plan, version } = await applyAssessment(db, WS, FLOW, advisor);
    expect(version).toBe(before + 1);
    const flow = plan.flows.find((f) => f.id === FLOW)!;
    expect(flow.decision).toBe("improve");
    expect(flow.scores).toEqual({ value: "high", evidence: "low", waiting: "high", volume: "high" });
    expect(flow.rationale).toMatch(/^From the assessment \(1 person\)/);
  });

  it("stores the documents and the analysis from a job, scoped to the workspace", async () => {
    await saveMaterial(db, WS, FLOW, "Tickets arrive by email and wait in a shared queue for triage.", advisor);
    await saveAnswers(db, WS, FLOW, advisor, { role: "Owner", answers: strong });
    const input = await assessmentInput(db, WS, FLOW);
    expect(input.material).toMatch(/shared queue/);
    expect(input.respondents).toHaveLength(1);
    const [{ id: wsId }] = await db.select({ id: workspaces.id }).from(workspaces).where(eq2(workspaces.slug, WS));
    const job = await createJob(db, wsId, advisor, { kind: "assess", flowId: FLOW, assessment: input });
    await runJob(db, job, async () => ({ analysis: analysis }));
    const v = await getAssessment(db, WS, FLOW, advisor);
    expect(v.analysis?.summary).toBe("Redesign it.");
    expect(v.analysedAt).not.toBeNull();
    expect(v.material).toMatch(/shared queue/);
    expect((await listAssessments(db, WS))[FLOW].analysed).toBe(true);
    // Another workspace doesn't see it.
    const [other] = await db.insert(workspaces).values({ slug: "other-ws", name: "Other" }).returning();
    await saveAnalysis(db, other.id, FLOW, { ...analysis, summary: "Other" });
    expect((await getAssessment(db, WS, FLOW, advisor)).analysis?.summary).toBe("Redesign it.");
  });

  const analysis = {
    summary: "Redesign it.", ratings: [{ dimension: "waiting" as const, rating: "high" as const, evidence: "wait in a shared queue" }],
    contradictions: [], gaps: [{ question: "How long is triage?", why: "Lead time" }],
    hypothesis: { outcome: "Solved", decisions: [{ question: "Who is it?", lane: "agent" as const, why: "Data lookup" }], removed: ["Triage queue"] },
  };

  it("cleans Claude's analysis and sends the answers and material", async () => {
    const a = toAnalysis({ ...analysis, ratings: [...analysis.ratings, { dimension: "waiting", rating: "low", evidence: "dup" }] });
    expect(a.ratings).toHaveLength(1);
    const input: AssessInput = { flow: { name: "Support", area: "", description: "" }, material: "Tickets wait in a shared queue.", respondents: [{ name: "Ana", role: "Owner", answers: strong }], result: (await import("@/domain/assessment")).assess([{ name: "Ana", role: "Owner", answers: strong }]) };
    let sent: { model: string; messages: Array<{ content: unknown }> } | undefined;
    const fake = { beta: { messages: { parse: async (params: never) => { sent = params; return { stop_reason: "end_turn", parsed_output: analysis }; } } } } as unknown as DiscoveryClient;
    expect((await analyseFlow(input, fake)).hypothesis.removed).toEqual(["Triage queue"]);
    expect(sent!.model).toBe("claude-opus-5-5");
    const content = String(sent!.messages[0].content);
    expect(content).toContain("shared queue");
    expect(content).toContain("Ana (Owner)");
    expect(content).toContain("Four or more");
  });

  it("needs something to read, and explains how to turn it on without a key", async () => {
    const empty: AssessInput = { flow: { name: "x", area: "", description: "" }, material: "", respondents: [], result: (await import("@/domain/assessment")).assess([]) };
    expect(() => assertAssessable(empty)).toThrow(/Paste some process documentation/);
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    const tok = process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_AUTH_TOKEN;
    await expect(analyseFlow({ ...empty, material: "x".repeat(50) })).rejects.toThrow(/ANTHROPIC_API_KEY/);
    if (key) process.env.ANTHROPIC_API_KEY = key;
    if (tok) process.env.ANTHROPIC_AUTH_TOKEN = tok;
  });
});
