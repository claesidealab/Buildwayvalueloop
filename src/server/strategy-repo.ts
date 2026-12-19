/**
 * Strategy plans: one versioned document per workspace (flows, scenarios, gates, ambition),
 * plus an append-only list of decisions recorded in leadership sessions.
 * Saves use optimistic concurrency: the caller sends the version it edited, and a newer
 * version on the server is a conflict, not a silent overwrite.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { assessmentAnswers, auditLog, designs, flowAssessments, processes, strategyPlans, users } from "./db/schema";
import { ConflictError, NotFoundError, workspaceBySlug, type Q } from "./repo";
import { emptyPlan, type StrategyDecision, type StrategyFlow, type StrategyPlan } from "@/domain/strategy";
import { assess, cleanAnswers, RECOMMENDATIONS, type Answers, type AssessmentResult, type FlowAnalysis, type Recommendation, type Respondent } from "@/domain/assessment";
import { examplePlan } from "@/templates/strategy-example";
import { customerService } from "@/templates";

export interface StoredPlan { plan: StrategyPlan; version: number; updatedAt: string }

async function audit(q: Q, workspaceId: string, actorId: string | null, action: string, subject: unknown) {
  await q.insert(auditLog).values({ workspaceId, actorId, action, subject });
}

/** The workspace's plan. Example workspaces start from the example plan; others from an empty one. */
export async function getStrategy(db: DB, wsSlug: string): Promise<StoredPlan> {
  const ws = await workspaceBySlug(db, wsSlug);
  const [row] = await db.select().from(strategyPlans).where(eq(strategyPlans.workspaceId, ws.id));
  if (row) return { plan: row.data, version: row.version, updatedAt: row.updatedAt.toISOString() };
  const plan = ws.isExample ? examplePlan() : emptyPlan(new Date().getUTCFullYear() + 1);
  const [created] = await db.insert(strategyPlans).values({ workspaceId: ws.id, data: plan }).onConflictDoNothing().returning();
  if (created) return { plan: created.data, version: created.version, updatedAt: created.updatedAt.toISOString() };
  return getStrategy(db, wsSlug);
}

/** Saves an edited plan. Decisions can't be changed this way; they are kept from the stored plan. */
export async function saveStrategy(db: DB, wsSlug: string, plan: StrategyPlan, baseVersion: number, actorId: string): Promise<StoredPlan> {
  await getStrategy(db, wsSlug); // make sure a row exists
  return db.transaction(async (tx) => {
    const ws = await workspaceBySlug(tx, wsSlug);
    const [row] = await tx.select().from(strategyPlans).where(eq(strategyPlans.workspaceId, ws.id)).for("update");
    if (row.version !== baseVersion) throw new ConflictError("Someone else changed the plan. Reload to see their changes.");
    const next: StrategyPlan = { ...plan, decisions: row.data.decisions, isExample: row.data.isExample };
    const [saved] = await tx.update(strategyPlans)
      .set({ data: next, version: row.version + 1, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(strategyPlans.workspaceId, ws.id)).returning();
    return { plan: saved.data, version: saved.version, updatedAt: saved.updatedAt.toISOString() };
  });
}

/** Records a decision taken in the room, with server time and the signed-in person's name. */
export async function recordDecision(db: DB, wsSlug: string, input: Pick<StrategyDecision, "kind" | "attendees" | "text">, actorId: string): Promise<StoredPlan> {
  await getStrategy(db, wsSlug);
  return db.transaction(async (tx) => {
    const ws = await workspaceBySlug(tx, wsSlug);
    const [row] = await tx.select().from(strategyPlans).where(eq(strategyPlans.workspaceId, ws.id)).for("update");
    const [who] = await tx.select({ name: users.name }).from(users).where(eq(users.id, actorId));
    const decision: StrategyDecision = { id: randomUUID(), at: new Date().toISOString(), recordedBy: who?.name ?? "Unknown", ...input };
    const data: StrategyPlan = { ...row.data, decisions: [...row.data.decisions, decision] };
    const [saved] = await tx.update(strategyPlans).set({ data, version: row.version + 1, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(strategyPlans.workspaceId, ws.id)).returning();
    await audit(tx, ws.id, actorId, "strategy.decision", { kind: input.kind, text: input.text });
    return { plan: saved.data, version: saved.version, updatedAt: saved.updatedAt.toISOString() };
  });
}

const slugify = (name: string) =>
  name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "process";

/** Creates an empty process for a flow so it can be mapped, and links the two. Returns the process id. */
export async function createProcessFromFlow(db: DB, wsSlug: string, flowId: string, actorId: string): Promise<{ processId: string; stored: StoredPlan }> {
  await getStrategy(db, wsSlug);
  return db.transaction(async (tx) => {
    const ws = await workspaceBySlug(tx, wsSlug);
    const [row] = await tx.select().from(strategyPlans).where(eq(strategyPlans.workspaceId, ws.id)).for("update");
    const flow = row.data.flows.find((f) => f.id === flowId);
    if (!flow) throw new NotFoundError("Flow not found");
    if (flow.processId) {
      const [existing] = await tx.select().from(processes).where(and(eq(processes.workspaceId, ws.id), eq(processes.slug, flow.processId)));
      if (existing) throw new ConflictError(`${flow.name} already has a process`);
    }
    const taken = new Set((await tx.select({ slug: processes.slug }).from(processes).where(eq(processes.workspaceId, ws.id))).map((p) => p.slug));
    const base = slugify(flow.name);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    const [p] = await tx.insert(processes).values({
      workspaceId: ws.id, slug, name: flow.name, unit: "case", stage: "find", gate: "amber", note: "Added from the strategy", position: taken.size,
    }).returning();
    // Generic starting assumptions; the team adjusts them in the value case.
    await tx.insert(designs).values({ workspaceId: ws.id, processId: p.id, version: 1, status: "draft", assumptions: { ...customerService.defaultAssumptions }, createdBy: actorId });
    const data: StrategyPlan = { ...row.data, flows: row.data.flows.map((f) => (f.id === flowId ? { ...f, processId: slug } : f)) };
    const [saved] = await tx.update(strategyPlans).set({ data, version: row.version + 1, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(strategyPlans.workspaceId, ws.id)).returning();
    await audit(tx, ws.id, actorId, "strategy.process_created", { flow: flow.name, process: slug });
    return { processId: slug, stored: { plan: saved.data, version: saved.version, updatedAt: saved.updatedAt.toISOString() } };
  });
}

/* ---------- Flow assessments: documents, interview answers, Claude's analysis ---------- */

export interface AssessmentView {
  flow: StrategyFlow;
  material: string;
  analysis: FlowAnalysis | null;
  analysedAt: string | null;
  respondents: Array<Respondent & { userId: string; updatedAt: string }>;
  /** The signed-in person's own answers, if any. */
  mine: { role: string; answers: Answers } | null;
  /** Scores and recommendation, computed on the server from everyone's answers. */
  result: AssessmentResult;
}

export interface AssessmentSummary { respondents: number; recommendation: Recommendation | null; coverage: number; analysed: boolean }

async function flowOf(db: DB, wsSlug: string, flowId: string) {
  const { plan } = await getStrategy(db, wsSlug);
  const flow = plan.flows.find((f) => f.id === flowId);
  if (!flow) throw new NotFoundError("Flow not found");
  return flow;
}

async function respondentsOf(db: Q, workspaceId: string, flowId: string) {
  const rows = await db.select({ userId: assessmentAnswers.userId, role: assessmentAnswers.role, answers: assessmentAnswers.answers, updatedAt: assessmentAnswers.updatedAt, name: users.name })
    .from(assessmentAnswers).innerJoin(users, eq(users.id, assessmentAnswers.userId))
    .where(and(eq(assessmentAnswers.workspaceId, workspaceId), eq(assessmentAnswers.flowId, flowId)))
    .orderBy(assessmentAnswers.updatedAt);
  return rows.map((r) => ({ userId: r.userId, name: r.name, role: r.role, answers: cleanAnswers(r.answers), updatedAt: r.updatedAt.toISOString() }));
}

export async function getAssessment(db: DB, wsSlug: string, flowId: string, userId: string): Promise<AssessmentView> {
  const flow = await flowOf(db, wsSlug, flowId);
  const ws = await workspaceBySlug(db, wsSlug);
  const [row] = await db.select().from(flowAssessments).where(and(eq(flowAssessments.workspaceId, ws.id), eq(flowAssessments.flowId, flowId)));
  const respondents = await respondentsOf(db, ws.id, flowId);
  const own = respondents.find((r) => r.userId === userId);
  return {
    flow, material: row?.material ?? "", analysis: row?.analysis ?? null, analysedAt: row?.analysedAt?.toISOString() ?? null,
    respondents, mine: own ? { role: own.role, answers: own.answers } : null, result: assess(respondents),
  };
}

/** One line per assessed flow, for the flow inventory. */
export async function listAssessments(db: DB, wsSlug: string): Promise<Record<string, AssessmentSummary>> {
  const ws = await workspaceBySlug(db, wsSlug);
  const answers = await db.select({ flowId: assessmentAnswers.flowId, answers: assessmentAnswers.answers }).from(assessmentAnswers).where(eq(assessmentAnswers.workspaceId, ws.id));
  const rows = await db.select({ flowId: flowAssessments.flowId, analysedAt: flowAssessments.analysedAt }).from(flowAssessments).where(eq(flowAssessments.workspaceId, ws.id));
  const byFlow = new Map<string, Respondent[]>();
  for (const a of answers) byFlow.set(a.flowId, [...(byFlow.get(a.flowId) ?? []), { name: "", role: "", answers: cleanAnswers(a.answers) }]);
  const out: Record<string, AssessmentSummary> = {};
  for (const id of new Set([...byFlow.keys(), ...rows.map((r) => r.flowId)])) {
    const res = assess(byFlow.get(id) ?? []);
    out[id] = { respondents: res.respondents, recommendation: res.recommendation, coverage: res.coverage, analysed: !!rows.find((r) => r.flowId === id)?.analysedAt };
  }
  return out;
}

/** Saves the signed-in person's interview answers (replacing their earlier ones). */
export async function saveAnswers(db: DB, wsSlug: string, flowId: string, userId: string, input: { role: string; answers: Answers }): Promise<AssessmentView> {
  const flow = await flowOf(db, wsSlug, flowId);
  const ws = await workspaceBySlug(db, wsSlug);
  const answers = cleanAnswers(input.answers);
  const role = input.role.trim().slice(0, 80);
  const [had] = await db.select({ u: assessmentAnswers.userId }).from(assessmentAnswers)
    .where(and(eq(assessmentAnswers.workspaceId, ws.id), eq(assessmentAnswers.flowId, flowId), eq(assessmentAnswers.userId, userId)));
  await db.insert(assessmentAnswers).values({ workspaceId: ws.id, flowId, userId, role, answers })
    .onConflictDoUpdate({ target: [assessmentAnswers.workspaceId, assessmentAnswers.flowId, assessmentAnswers.userId], set: { role, answers, updatedAt: new Date() } });
  if (!had) await audit(db, ws.id, userId, "assessment.answered", { flow: flow.name });
  return getAssessment(db, wsSlug, flowId, userId);
}

/** Saves the documents pasted for a flow. */
export async function saveMaterial(db: DB, wsSlug: string, flowId: string, material: string, actorId: string): Promise<AssessmentView> {
  await flowOf(db, wsSlug, flowId);
  const ws = await workspaceBySlug(db, wsSlug);
  await db.insert(flowAssessments).values({ workspaceId: ws.id, flowId, material, updatedBy: actorId })
    .onConflictDoUpdate({ target: [flowAssessments.workspaceId, flowAssessments.flowId], set: { material, updatedAt: new Date(), updatedBy: actorId } });
  return getAssessment(db, wsSlug, flowId, actorId);
}

/** Stores Claude's analysis; called by the job when it finishes. */
export async function saveAnalysis(db: DB, workspaceId: string, flowId: string, analysis: FlowAnalysis): Promise<void> {
  await db.insert(flowAssessments).values({ workspaceId, flowId, analysis, analysedAt: new Date() })
    .onConflictDoUpdate({ target: [flowAssessments.workspaceId, flowAssessments.flowId], set: { analysis, analysedAt: new Date() } });
}

/** What Claude needs to analyse a flow. */
export async function assessmentInput(db: DB, wsSlug: string, flowId: string) {
  const view = await getAssessment(db, wsSlug, flowId, "00000000-0000-0000-0000-000000000000");
  return {
    flow: { name: view.flow.name, area: view.flow.area, description: view.flow.description },
    material: view.material,
    respondents: view.respondents.map(({ name, role, answers }) => ({ name, role, answers })),
    result: view.result,
  };
}

/**
 * Writes the assessment into the flow inventory: the ratings and decision computed from the
 * answers (never values sent by the client), with the main reason as the rationale.
 */
export async function applyAssessment(db: DB, wsSlug: string, flowId: string, actorId: string): Promise<StoredPlan> {
  const { result, flow } = await getAssessment(db, wsSlug, flowId, actorId);
  if (!result.flowScores || !result.recommendation) throw new ConflictError("Answer at least half of the interview, including volume, time, waiting and kind of work, before applying it to the flow.");
  const scores = result.flowScores;
  const rec = RECOMMENDATIONS[result.recommendation];
  return db.transaction(async (tx) => {
    const ws = await workspaceBySlug(tx, wsSlug);
    const [row] = await tx.select().from(strategyPlans).where(eq(strategyPlans.workspaceId, ws.id)).for("update");
    const rationale = `From the assessment (${result.respondents} ${result.respondents === 1 ? "person" : "people"}): ${rec.label}. ${result.reasons[0] ?? ""}`.trim().slice(0, 1000);
    const data: StrategyPlan = { ...row.data, flows: row.data.flows.map((f) => (f.id === flowId ? { ...f, scores, decision: rec.decision, rationale } : f)) };
    const [saved] = await tx.update(strategyPlans).set({ data, version: row.version + 1, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(strategyPlans.workspaceId, ws.id)).returning();
    await audit(tx, ws.id, actorId, "assessment.applied", { flow: flow.name, recommendation: result.recommendation });
    return { plan: saved.data, version: saved.version, updatedAt: saved.updatedAt.toISOString() };
  });
}
