/**
 * Database schema (Postgres, via Drizzle). Source of truth for migrations in /drizzle.
 * Every tenant-owned table carries workspace_id; all queries in src/server/repo.ts filter on it.
 */
import { sql } from "drizzle-orm";
import { check, uniqueIndex, boolean, doublePrecision, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uuid, bigserial, date } from "drizzle-orm/pg-core";
import type { Assumptions, StepDefinition } from "@/domain/types";
import type { StrategyPlan } from "@/domain/strategy";
import type { NativeDesign } from "@/domain/native";
import type { Answers, FlowAnalysis } from "@/domain/assessment";

export const memberRole = pgEnum("member_role", ["advisor", "customer_admin", "process_owner", "viewer"]);
export const processStage = pgEnum("process_stage", ["not_started", "find", "build", "run"]);
export const gateStatus = pgEnum("gate_status", ["red", "amber", "green"]);
export const rating = pgEnum("rating", ["low", "medium", "high"]);
export const designStatus = pgEnum("design_status", ["draft", "approved"]);
export const stepPhase = pgEnum("step_phase", ["both", "as-is", "to-be"]);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  isExample: boolean("is_example").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  isBuildway: boolean("is_buildway").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
});

/** A sign-in identity at a provider (Microsoft Entra ID, Google). One user can have several. */
export const identities = pgTable("identities", {
  provider: text("provider").notNull(),
  subject: text("subject").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.provider, t.subject] })]);

/** Sessions. The cookie holds a random token; only its SHA-256 hash is stored. */
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Pending invitations, accepted when someone signs in with the invited email. */
export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: memberRole("role").notNull(),
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique().on(t.workspaceId, t.email)]);

export const memberships = pgTable("memberships", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: memberRole("role").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]);

export const processes = pgTable("processes", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  templateId: text("template_id"),
  templateVersion: text("template_version"),
  unit: text("unit").notNull().default("case"),
  stage: processStage("stage").notNull().default("not_started"),
  gate: gateStatus("gate").notNull().default("red"),
  note: text("note").notNull().default(""),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique().on(t.workspaceId, t.slug)]);

export const steps = pgTable("steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  position: integer("position").notNull(),
  minutesPerCase: doublePrecision("minutes_per_case").notNull(),
  fitVolume: rating("fit_volume").notNull(),
  fitRuleBased: rating("fit_rule_based").notNull(),
  fitDataReady: rating("fit_data_ready").notNull(),
  fitErrorRisk: rating("fit_error_risk").notNull(),
  /** Share of cases passing through the step, 0–100. */
  caseShare: doublePrecision("case_share").notNull().default(100),
  phase: stepPhase("phase").notNull().default("both"),
  /** Horizontal canvas position; also the step order. */
  posX: doublePrecision("pos_x").notNull().default(0),
  /** Deleted steps are kept (archived) so approved baselines and uploaded figures still resolve. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, (t) => [
  unique().on(t.processId, t.key),
  check("case_share_range", sql`${t.caseShare} between 0 and 100`),
  check("minutes_non_negative", sql`${t.minutesPerCase} >= 0`),
]);

/** Arrows between steps on the process map. */
export const processEdges = pgTable("process_edges", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  fromStepId: uuid("from_step_id").notNull().references(() => steps.id, { onDelete: "cascade" }),
  toStepId: uuid("to_step_id").notNull().references(() => steps.id, { onDelete: "cascade" }),
  label: text("label"),
}, (t) => [unique().on(t.fromStepId, t.toStepId)]);

/** One mutable draft per process; approving copies it into an immutable approved design. */
export const designs = pgTable("designs", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  status: designStatus("status").notNull(),
  assumptions: jsonb("assumptions").$type<Assumptions>().notNull(),
  /** Approved designs freeze the step definitions they were valued with. */
  stepsSnapshot: jsonb("steps_snapshot").$type<StepDefinition[]>(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique().on(t.processId, t.version),
  uniqueIndex("one_draft_per_process").on(t.processId).where(sql`${t.status} = 'draft'`),
]);

export const designSteps = pgTable("design_steps", {
  designId: uuid("design_id").notNull().references(() => designs.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").notNull().references(() => steps.id, { onDelete: "cascade" }),
  autonomy: smallint("autonomy").notNull(),
  isSystem: boolean("is_system").notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.designId, t.stepId] }),
  check("autonomy_range", sql`${t.autonomy} between 0 and 4`),
]);

export const baselines = pgTable("baselines", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  designId: uuid("design_id").notNull().references(() => designs.id),
  netValueSek: doublePrecision("net_value_sek").notNull(),
  lowSek: doublePrecision("low_sek").notNull(),
  highSek: doublePrecision("high_sek").notNull(),
  approvedBy: uuid("approved_by").notNull().references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Metric values per period, per process and optionally per step. Filled by CSV upload and connectors. */
export const actuals = pgTable("actuals", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").references(() => steps.id, { onDelete: "cascade" }),
  metric: text("metric").notNull(),
  periodStart: date("period_start").notNull(),
  value: doublePrecision("value").notNull(),
  source: text("source").notNull(),
  importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // One value per process, step (or none), metric, month and source; re-uploads replace it.
  unique("actuals_one_value").on(t.processId, t.stepId, t.metric, t.periodStart, t.source).nullsNotDistinct(),
]);

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").references(() => users.id),
  action: text("action").notNull(),
  subject: jsonb("subject").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

/** One strategy plan per workspace: flows, scenarios, gates, ambition and decisions, as a versioned document. */
export const strategyPlans = pgTable("strategy_plans", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<StrategyPlan>().notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/** Discussion on a process step, so a redesign can be agreed between workshops. */
export const stepComments = pgTable("step_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").notNull().references(() => steps.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: text("resolved_by"),
}, (t) => [check("step_comments_body_len", sql`char_length(${t.body}) between 1 and 2000`)]);

/** Agent registry: one record per agent-carried step, with owner, platform, status, risk and cost settings. */
export const agents = pgTable("agents", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  processId: uuid("process_id").notNull().references(() => processes.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").notNull().references(() => steps.id, { onDelete: "cascade" }).unique(),
  name: text("name").notNull(),
  platform: text("platform").notNull().default(""),
  owner: text("owner").notNull().default(""),
  model: text("model").notNull().default(""),
  status: text("status").notNull().default("planned"),
  risk: text("risk").notNull().default("minimal"),
  monthlyBudget: doublePrecision("monthly_budget"),
  priceIn: doublePrecision("price_in"),
  priceOut: doublePrecision("price_out"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("agents_status", sql`${t.status} in ('planned', 'shadow', 'live', 'paused')`),
  check("agents_risk", sql`${t.risk} in ('minimal', 'limited', 'high')`),
]);

/** AI-native redesign of a process: outcome, measures, triggers and decisions, one per process. */
export const nativeDesigns = pgTable("native_designs", {
  processId: uuid("process_id").primaryKey().references(() => processes.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<NativeDesign>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/**
 * Claude work that takes longer than a web request may run (proposals, drafts, discovery).
 * The request saves a job; a background function runs it; the page polls until it's done.
 */
export const aiJobs = pgTable("ai_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  input: jsonb("input").$type<unknown>().notNull(),
  status: text("status").notNull().default("pending"),
  result: jsonb("result").$type<unknown>(),
  error: text("error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (t) => [
  check("ai_jobs_status", sql`${t.status} in ('pending', 'running', 'done', 'failed')`),
  check("ai_jobs_kind", sql`${t.kind} in ('native', 'draft', 'discover', 'assess')`),
]);

/**
 * Assessment of a strategy flow: the documents pasted for it and Claude's analysis.
 * Flows live inside the strategy plan, so flow_id is the plan's flow id (no foreign key).
 */
export const flowAssessments = pgTable("flow_assessments", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  flowId: text("flow_id").notNull(),
  material: text("material").notNull().default(""),
  analysis: jsonb("analysis").$type<FlowAnalysis>(),
  analysedAt: timestamp("analysed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.flowId] })]);

/** One person's interview answers for a flow. */
export const assessmentAnswers = pgTable("assessment_answers", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  flowId: text("flow_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default(""),
  answers: jsonb("answers").$type<Answers>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.flowId, t.userId] })]);
