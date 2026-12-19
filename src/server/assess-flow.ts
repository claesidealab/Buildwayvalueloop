/**
 * Claude's reading of a flow assessment: the flow's documents (process descriptions, SOPs,
 * ticket exports, interview notes) and people's interview answers, next to the computed scores.
 * It rates each dimension with the evidence it rests on, points out where documents and answers
 * disagree, lists what to ask next, and sketches a first AI-native hypothesis to test.
 *
 * Advisory only: the scores the plan uses are computed from the answers in src/domain/assessment.
 * Needs ANTHROPIC_API_KEY; without one the endpoint answers 503 and the rest of the assessment
 * works as before.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { assertAiConfigured, DiscoveryDeclinedError, DiscoveryUnavailableError, MODEL, type DiscoveryClient } from "./discovery";
import { DIMENSIONS, QUESTIONS, formatAnswer, type AssessmentResult, type Dimension, type FlowAnalysis, type Respondent } from "@/domain/assessment";

const dimension = z.enum(DIMENSIONS.map((d) => d.id) as [Dimension, ...Dimension[]]);

export const AnalysisSchema = z.object({
  summary: z.string().describe("Three or four sentences: should this flow be redesigned AI-native, and why, in plain words"),
  ratings: z.array(z.object({
    dimension,
    rating: z.enum(["low", "medium", "high"]),
    evidence: z.string().describe("A short quote from the material or a reference to an answer that supports the rating"),
  })).describe("One per dimension where the material or answers say something"),
  contradictions: z.array(z.string()).describe("Where documents and answers, or two people, disagree; empty if none"),
  gaps: z.array(z.object({ question: z.string(), why: z.string() })).describe("Up to 6 questions to ask next, most important first"),
  hypothesis: z.object({
    outcome: z.string().describe("The outcome the flow exists for, in the receiver's terms"),
    decisions: z.array(z.object({
      question: z.string().describe("The decision as a short question"),
      lane: z.enum(["agent", "human", "system"]),
      why: z.string().describe("Why this lane"),
    })).describe("3 to 6 key decisions of an AI-native design"),
    removed: z.array(z.string()).describe("Today's steps, queues or waits that would disappear"),
  }),
});

export const ASSESS_PROMPT = `You help a company decide whether to redesign a business flow to be AI-native, and how.

What studies of AI value find matters most, and what to look for:
- Redesign pays most where lead time is dominated by waiting, handovers and rework, not hands-on work.
- The prize must be large: many cases, many hours, delays that cost customers or money.
- Agents do well at gathering, reading, checking and writing information, on standard cases with written rules and data they can reach. Judgement on relationships and physical work suit them less.
- Costly, irreversible or rights-affecting decisions need human checkpoints; under the EU AI Act some uses are high-risk.
- Most of the effort is people and process: one owner for the whole flow and involving the people who do the work.
- Fixed rules beat agents for fully standard, rule-bound work with little waiting.

Read the material and the interview answers. Rate each dimension with evidence, quoting briefly. Point out contradictions, especially where documents and people disagree or people disagree with each other: that is often where the real problem is. List the most useful questions still to ask. Then sketch a first AI-native hypothesis: start from the outcome, name the key decisions and who makes each (agent, system, person), and what disappears.

Be honest when the flow shouldn't be redesigned. Don't invent figures that aren't in the material. Write in plain English, short and specific.`;

export interface AssessInput {
  flow: { name: string; area: string; description: string };
  material: string;
  respondents: Respondent[];
  result: AssessmentResult;
}

const pct = (x: number | null) => (x === null ? "not answered" : `${Math.round(x * 100)}/100`);

/** The answers and computed scores as compact text for the prompt. */
export function describeAssessment(input: AssessInput): string {
  const people = input.respondents.map((r) => {
    const lines = QUESTIONS.filter((q) => r.answers[q.id] !== undefined).map((q) => `  - ${q.text} ${formatAnswer(q, r.answers[q.id])}`);
    return `${r.name}${r.role ? ` (${r.role})` : ""}:\n${lines.join("\n") || "  (no answers yet)"}`;
  });
  const s = input.result.scores;
  const scores = DIMENSIONS.map((d) => `${d.label}: ${pct(s[d.id])}`).join(", ");
  return `Flow: ${input.flow.name}${input.flow.area ? ` (${input.flow.area})` : ""}\n${input.flow.description}\n\nInterview answers:\n${people.join("\n\n") || "(none yet)"}\n\nComputed scores (0-100): ${scores}. Recommendation from the scores: ${input.result.recommendation ?? "not enough answers yet"}.`;
}

/** Checks before a job starts: there is something to read, and Claude is set up. */
export function assertAssessable(input: AssessInput): void {
  if (input.material.trim().length < 40 && input.respondents.length === 0) {
    throw new DiscoveryDeclinedError("Paste some process documentation or answer the interview first, so Claude has something to read.");
  }
  assertAiConfigured("Analysing with Claude");
}

const cut = (s: string, n: number) => s.trim().slice(0, n);

/** Cleans Claude's answer: one rating per dimension, bounded lengths and counts. */
export function toAnalysis(a: z.infer<typeof AnalysisSchema>): FlowAnalysis {
  const seen = new Set<Dimension>();
  return {
    summary: cut(a.summary, 1500),
    ratings: a.ratings.filter((r) => !seen.has(r.dimension) && seen.add(r.dimension)).map((r) => ({ dimension: r.dimension, rating: r.rating, evidence: cut(r.evidence, 400) })),
    contradictions: a.contradictions.slice(0, 10).map((c) => cut(c, 400)).filter(Boolean),
    gaps: a.gaps.slice(0, 8).map((g) => ({ question: cut(g.question, 300), why: cut(g.why, 300) })).filter((g) => g.question),
    hypothesis: {
      outcome: cut(a.hypothesis.outcome, 400),
      decisions: a.hypothesis.decisions.slice(0, 10).map((d) => ({ question: cut(d.question, 160), lane: d.lane, why: cut(d.why, 300) })).filter((d) => d.question),
      removed: a.hypothesis.removed.slice(0, 12).map((r) => cut(r, 160)).filter(Boolean),
    },
  };
}

export async function analyseFlow(input: AssessInput, client?: DiscoveryClient): Promise<FlowAnalysis> {
  let c = client;
  if (!c) {
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      throw new DiscoveryUnavailableError("Analysing with Claude isn't set up. Add an ANTHROPIC_API_KEY to the site's environment variables.");
    }
    c = new Anthropic();
  }
  try {
    const response = await c.beta.messages.parse({
      model: MODEL,
      max_tokens: 12000,
      system: ASSESS_PROMPT,
      output_config: { effort: "high", format: betaZodOutputFormat(AnalysisSchema) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: `<assessment>\n${describeAssessment(input)}\n</assessment>${input.material.trim() ? `\n<material>\n${input.material}\n</material>` : ""}` }],
    });
    if (response.stop_reason === "refusal") throw new DiscoveryDeclinedError("Claude declined to analyse this flow.");
    if (response.stop_reason === "max_tokens") throw new DiscoveryDeclinedError("The answer was cut off. Try again with shorter material.");
    if (!response.parsed_output) throw new DiscoveryDeclinedError("Claude's answer couldn't be read. Please try again.");
    return toAnalysis(response.parsed_output);
  } catch (e) {
    if (e instanceof DiscoveryDeclinedError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new DiscoveryUnavailableError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.RateLimitError) throw new DiscoveryUnavailableError("Claude is busy right now. Try again in a minute.");
    if (e instanceof Anthropic.APIConnectionError) throw new DiscoveryUnavailableError("Couldn't reach Claude. Check the site's network access.");
    throw e;
  }
}
