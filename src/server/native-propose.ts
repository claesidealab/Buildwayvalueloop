/**
 * Claude's first proposal for an AI-native design. It reads the mapped process (steps, times,
 * case shares, agent fit) and optional notes, then designs the work from the outcome: the
 * decisions needed, who or what makes each, when an agent acts alone and where it hands over.
 * People review and edit the proposal; nothing is saved until they accept it.
 *
 * Needs ANTHROPIC_API_KEY, like the as-is draft. Without one the endpoint answers 503 and the
 * screen offers the template's example design instead.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { assertAiConfigured, DiscoveryDeclinedError, DiscoveryUnavailableError, MODEL, type DiscoveryClient } from "./discovery";
import { normaliseDesign, REFERENCE_CONFIDENCE, type NativeDecision, type NativeDesign } from "@/domain/native";
import type { Assumptions, ProcessEdge, StepDefinition } from "@/domain/types";

export const ProposalSchema = z.object({
  outcome: z.string().describe("One sentence: the outcome the customer of this process wants, in their terms"),
  measures: z.array(z.object({ label: z.string(), target: z.string().describe("A target to agree, e.g. 'Median under 2 h'") })).describe("3 or 4 outcome measures"),
  triggers: z.array(z.object({ id: z.string(), label: z.string(), next: z.array(z.string()).describe("Decision ids the trigger starts") })).describe("What starts the work, including proactive signals where they make sense; 1 to 3"),
  decisions: z.array(z.object({
    id: z.string().describe("Short lowercase id, e.g. 'eligible'"),
    question: z.string().describe("The decision as a short question, e.g. 'May we refund this?', or an action for system steps"),
    lane: z.enum(["agent", "human", "system"]),
    level: z.number().describe("Agent autonomy: 3 acts and escalates, 4 acts alone. 0 for people, 4 for systems"),
    confidence: z.number().describe("Confidence threshold in percent at which the agent acts alone, 70-97"),
    limit: z.number().nullable().describe("Largest amount the agent may commit alone, or null"),
    inputs: z.string(), actsAloneWhen: z.string(), handoverTo: z.string().nullable().describe("Id of the decision that takes what this one doesn't handle alone"),
    guardrails: z.string(), output: z.string(),
    caseShare: z.number().describe("Percent of all cases that reach this decision; 0 for a person who only takes hand-overs"),
    aloneAtReference: z.number().describe("Percent an agent would handle alone at 85% confidence; a careful estimate"),
    minutesIfManual: z.number().describe("Minutes a person spends making this decision; use the mapped step times"),
    errorRateAtReference: z.number().describe("Extra wrong decisions versus a person, percent of those taken alone, at 85% confidence; usually 0.1-2"),
    errorCost: z.number().describe("Cost of one wrong decision in the process currency; a careful estimate"),
    order: z.number().describe("Column on the map, 0-based, left to right"),
    next: z.array(z.string()).describe("Ids of decisions that follow"),
  })).describe("4 to 12 decisions"),
  removed: z.array(z.string()).describe("Today's steps, queues or waits that disappear in this design"),
});

export type Proposal = z.infer<typeof ProposalSchema>;

export const PROPOSE_PROMPT = `You redesign business processes to be AI-native.

Don't automate today's steps one by one. Start from the outcome the process exists for, then design the fewest decisions needed to reach it. For each decision choose who makes it: an AI agent (judgement on data, at scale), a system (fixed rules and transactions) or a person (exceptions, accountability, empathy, sampling for quality). Agents act alone above a confidence threshold and within limits, and hand over the rest with context to a named person decision. Add guardrails that make acting alone safe, and a feedback loop where people's decisions improve the agent.

Remove hand-offs, queues and steps that only exist because people did the work. Consider proactive triggers that prevent cases before customers ask.

Use the mapped steps' minutes and case shares for minutesIfManual and caseShare, so the comparison with today is fair. Estimate shares and error figures carefully: these are planning figures for a workshop to challenge. Write in plain English, short and specific.`;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "d";
const cut = (s: string, n: number) => s.trim().slice(0, n);

/** Cleans Claude's proposal into a design: safe ids, numbers in range, links to decisions that exist. */
export function toNativeDesign(p: Proposal): NativeDesign {
  const idMap = new Map<string, string>();
  const used = new Set<string>();
  const uniq = (raw: string) => { let id = slug(raw), n = 2; while (used.has(id)) id = `${slug(raw)}-${n++}`; used.add(id); return id; };
  const decisions: NativeDecision[] = p.decisions.slice(0, 30).map((d) => {
    const id = uniq(d.id);
    idMap.set(d.id, id);
    return {
      id, question: cut(d.question, 120) || "Decision", lane: d.lane, level: Math.round(clamp(d.level, 0, 4)) as NativeDecision["level"],
      confidence: Math.round(clamp(d.confidence || REFERENCE_CONFIDENCE, 50, 99)), limit: d.limit === null ? null : clamp(d.limit, 0, 1e9),
      inputs: cut(d.inputs, 400), actsAloneWhen: cut(d.actsAloneWhen, 400), handoverTo: d.handoverTo, guardrails: cut(d.guardrails, 400), output: cut(d.output, 400),
      caseShare: clamp(d.caseShare, 0, 100), aloneAtReference: clamp(d.aloneAtReference, 0, 100), minutesIfManual: clamp(d.minutesIfManual, 0, 1440),
      errorRateAtReference: clamp(d.errorRateAtReference, 0, 50), errorCost: clamp(d.errorCost, 0, 1e9),
      x: Math.round(clamp(d.order, 0, 40)) * 220, next: d.next,
    };
  });
  const mapId = (x: string | null) => (x && idMap.get(x)) ?? null;
  for (const d of decisions) {
    d.handoverTo = mapId(d.handoverTo);
    d.next = d.next.map(mapId).filter((x): x is string => !!x);
  }
  const triggers = p.triggers.slice(0, 8).map((t) => ({ id: uniq(`t-${t.id}`), label: cut(t.label, 80) || "Trigger", next: t.next.map(mapId).filter((x): x is string => !!x) }));
  return normaliseDesign({
    outcome: cut(p.outcome, 400),
    measures: p.measures.slice(0, 8).map((m) => ({ label: cut(m.label, 80), target: cut(m.target, 80) })),
    triggers, decisions,
    removed: p.removed.slice(0, 20).map((r) => cut(r, 80)).filter(Boolean),
    source: "ai", useForValueCase: false,
  });
}

export interface ProcessForProposal {
  name: string;
  unit: string;
  steps: StepDefinition[];
  edges: ProcessEdge[];
  assumptions: Assumptions;
}

/** The mapped process as compact text for the prompt. */
export function describeProcess(p: ProcessForProposal): string {
  const today = p.steps.filter((s) => s.phase !== "to-be");
  const lines = today.map((s) => `- ${s.id}: ${s.name}. ${s.description} ${s.minutesPerCase} min per ${p.unit}, ${s.caseShare ?? 100}% of cases. Fit: volume ${s.fit.volume}, rule-based ${s.fit.ruleBased}, data ready ${s.fit.dataReady}, error risk ${s.fit.errorRisk}.`);
  const arrows = p.edges.map((e) => `${e.from} → ${e.to}`).join(", ");
  return `Process: ${p.name}\nOne case is a ${p.unit}. ${p.assumptions.casesPerMonth} cases per month, ${p.assumptions.costPerHour} per staff hour.\nSteps today:\n${lines.join("\n")}\nArrows: ${arrows || "in order"}`;
}

/** Checks before a job starts: there is a map to compare with, and Claude is set up. */
export function assertProposable(p: ProcessForProposal): void {
  if (!p.steps.some((s) => s.phase !== "to-be")) throw new DiscoveryDeclinedError("Map today's process first, so the proposal can be compared with it.");
  assertAiConfigured("Proposing with Claude");
}

export async function proposeNative(p: ProcessForProposal, notes: string, client?: DiscoveryClient): Promise<NativeDesign> {
  if (!p.steps.some((s) => s.phase !== "to-be")) throw new DiscoveryDeclinedError("Map today's process first, so the proposal can be compared with it.");
  let c = client;
  if (!c) {
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      throw new DiscoveryUnavailableError("Proposing with Claude isn't set up. Add an ANTHROPIC_API_KEY to the site's environment variables.");
    }
    c = new Anthropic();
  }
  try {
    const response = await c.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      system: PROPOSE_PROMPT,
      output_config: { effort: "high", format: betaZodOutputFormat(ProposalSchema) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: `<process>\n${describeProcess(p)}\n</process>${notes.trim() ? `\n<notes>\n${notes}\n</notes>` : ""}` }],
    });
    if (response.stop_reason === "refusal") throw new DiscoveryDeclinedError("Claude declined to propose a design for this process.");
    if (response.stop_reason === "max_tokens") throw new DiscoveryDeclinedError("The answer was cut off. Try again with shorter notes.");
    if (!response.parsed_output) throw new DiscoveryDeclinedError("Claude's answer couldn't be read. Please try again.");
    return toNativeDesign(response.parsed_output);
  } catch (e) {
    if (e instanceof DiscoveryDeclinedError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new DiscoveryUnavailableError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.RateLimitError) throw new DiscoveryUnavailableError("Claude is busy right now. Try again in a minute.");
    if (e instanceof Anthropic.APIConnectionError) throw new DiscoveryUnavailableError("Couldn't reach Claude. Check the site's network access.");
    throw e;
  }
}
