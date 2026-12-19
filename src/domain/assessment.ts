/**
 * Flow assessment: which flows to redesign, and how.
 *
 * People who know a flow answer a short interview in the platform (the process owner, people
 * doing the work, people downstream). Together with the flow's documents, the answers give
 * transparent scores and a recommendation per flow. The questions follow what studies of AI
 * value find matters most: redesign whole workflows where waiting and handovers dominate
 * (McKinsey State of AI), focus on high-value core flows (BCG), pick work agents do well:
 * gathering and checking information, standard cases, written rules, accessible data
 * (McKinsey's lessons from agent builds), and treat people, ownership and risk controls as
 * most of the work (BCG 10-20-70; agent controls).
 *
 * Nothing here is specific to a process type; the questions are general.
 */
import type { FlowDecision, FlowScores } from "./strategy";
import type { Rating } from "./types";

export type Dimension = "value" | "volume" | "waiting" | "agentFit" | "evidence" | "risk" | "readiness";

export type QuestionGroup = "outcome" | "waiting" | "decisions" | "data" | "risk" | "readiness";

export interface ChoiceOption { label: string; score: number }

export interface Question {
  id: string;
  group: QuestionGroup;
  text: string;
  help?: string;
  kind: "number" | "choice" | "text";
  unit?: string;
  options?: ChoiceOption[];
  /** Number questions: sensible bounds for the input. */
  min?: number;
  max?: number;
}

export const GROUPS: Array<{ group: QuestionGroup; title: string; why: string }> = [
  { group: "outcome", title: "Outcome and value", why: "Redesign pays where the prize is large: volume × time × cost." },
  { group: "waiting", title: "Waiting and handovers", why: "Most lead time is usually waiting. That is where an AI-native redesign gains most." },
  { group: "decisions", title: "The decisions in the flow", why: "Agents do best at gathering and checking information, on standard cases with written rules." },
  { group: "data", title: "Data and systems", why: "Agents can only act on data they can reach." },
  { group: "risk", title: "Risk", why: "The cost and reversibility of mistakes decide how much an agent may do alone." },
  { group: "readiness", title: "Readiness", why: "About 70% of the effort is people and process, not technology." },
];

const opts = (...xs: Array<[string, number]>): ChoiceOption[] => xs.map(([label, score]) => ({ label, score }));

export const QUESTIONS: Question[] = [
  { id: "outcome", group: "outcome", kind: "text", text: "What outcome does the flow exist for, in the customer's or receiver's terms?", help: "For example: the customer's issue is resolved and they know it." },
  { id: "casesPerMonth", group: "outcome", kind: "number", unit: "cases / month", min: 0, max: 10_000_000, text: "How many cases go through the flow in a month?" },
  { id: "minutesPerCase", group: "outcome", kind: "number", unit: "min / case", min: 0, max: 10_000, text: "How many minutes of hands-on work does one case take, all people together?", help: "Only time someone actually works on the case, not waiting." },
  { id: "delayCost", group: "outcome", kind: "choice", text: "What does a slow case cost?", options: opts(["Little", 0.2], ["Some cost or annoyance", 0.6], ["Customers leave, money or deadlines are lost", 1]) },
  { id: "leadTimeHours", group: "waiting", kind: "number", unit: "hours", min: 0, max: 100_000, text: "How long does a typical case take from start to done, in calendar hours?", help: "Two working days ≈ 48 hours." },
  { id: "handovers", group: "waiting", kind: "choice", text: "How many teams or roles does a case pass through?", options: opts(["One", 0.1], ["Two or three", 0.6], ["Four or more", 1]) },
  { id: "rework", group: "waiting", kind: "choice", text: "How many cases need rework, a second contact or chasing?", options: opts(["Under 10%", 0.15], ["10–30%", 0.6], ["Over 30%", 1]) },
  { id: "waitsWhere", group: "waiting", kind: "text", text: "Where do cases wait longest, and why?" },
  { id: "standardShare", group: "decisions", kind: "choice", text: "How many cases are standard, handled the same way every time?", options: opts(["Under half", 0.2], ["About two thirds", 0.6], ["Nine in ten or more", 1]) },
  { id: "rulesWritten", group: "decisions", kind: "choice", text: "Are the rules and policies for the decisions written down?", options: opts(["No, it's in people's heads", 0.1], ["Partly", 0.5], ["Yes, and up to date", 1]) },
  { id: "workType", group: "decisions", kind: "choice", text: "What is most of the work?", options: opts(["Physical work or on-site", 0.1], ["Judgement, negotiation or relationships", 0.45], ["Finding, reading, checking and writing information", 1]) },
  { id: "keyDecisions", group: "decisions", kind: "text", text: "Which decisions in the flow matter most for the outcome?" },
  { id: "dataDigital", group: "data", kind: "choice", text: "Where is the information a case needs?", options: opts(["Paper, email and people's memory", 0.1], ["Mixed", 0.5], ["Structured, in systems", 1]) },
  { id: "knowledge", group: "data", kind: "choice", text: "Is there an up-to-date knowledge base or set of instructions?", options: opts(["No", 0.1], ["Partly", 0.5], ["Yes", 1]) },
  { id: "systemsAccess", group: "data", kind: "choice", text: "Can the systems involved be reached by other software (APIs)?", options: opts(["No or unknown", 0.1], ["Some of them", 0.5], ["Yes", 1]) },
  { id: "errorCost", group: "risk", kind: "choice", text: "What does a wrong decision cost?", options: opts(["Small, easily noticed", 0.1], ["Noticeable", 0.5], ["Serious: money, safety or reputation", 1]) },
  { id: "reversible", group: "risk", kind: "choice", text: "Can a wrong decision be undone?", options: opts(["Easily", 0.1], ["With effort", 0.5], ["No", 1]) },
  { id: "regulated", group: "risk", kind: "choice", text: "Does the flow decide on people's rights or access, such as credit, jobs, health or benefits?", help: "Such uses can be high-risk under the EU AI Act.", options: opts(["No", 0], ["Partly", 0.5], ["Yes", 1]) },
  { id: "owner", group: "readiness", kind: "choice", text: "Is there one named owner with a mandate to change the whole flow?", options: opts(["No", 0.1], ["Partly, per department", 0.5], ["Yes", 1]) },
  { id: "appetite", group: "readiness", kind: "choice", text: "How does the team see changing the way it works?", options: opts(["Against it", 0.1], ["Neutral", 0.5], ["Asking for it", 1]) },
  { id: "frontline", group: "readiness", kind: "choice", text: "Will the people who do the work today help design the new way?", options: opts(["No", 0.1], ["Planned", 0.5], ["Yes, already involved", 1]) },
];

const BY_ID = new Map(QUESTIONS.map((q) => [q.id, q]));

/** One person's answers: number for number questions, option index for choices, text for text. */
export type Answers = Record<string, number | string>;

export interface Respondent { name: string; role: string; answers: Answers }

const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;

/** Score 0–1 of one choice answer, or null if missing or out of range. */
export function choiceScore(q: Question, a: number | string | undefined): number | null {
  if (q.kind !== "choice" || typeof a !== "number" || !q.options || !Number.isInteger(a) || a < 0 || a >= q.options.length) return null;
  return q.options[a].score;
}

const num = (a: number | string | undefined) => (typeof a === "number" && Number.isFinite(a) && a >= 0 ? a : null);

/**
 * Combines several people's answers: the median of their numbers and of their choice scores.
 * Text answers are collected with who wrote them.
 */
export function combine(respondents: Respondent[]): { numbers: Record<string, number>; choices: Record<string, number>; texts: Record<string, Array<{ name: string; text: string }>> } {
  const numbers: Record<string, number> = {}, choices: Record<string, number> = {}, texts: Record<string, Array<{ name: string; text: string }>> = {};
  for (const q of QUESTIONS) {
    if (q.kind === "number") {
      const xs = respondents.map((r) => num(r.answers[q.id])).filter((x): x is number => x !== null);
      if (xs.length) numbers[q.id] = median(xs);
    } else if (q.kind === "choice") {
      const xs = respondents.map((r) => choiceScore(q, r.answers[q.id])).filter((x): x is number => x !== null);
      if (xs.length) choices[q.id] = median(xs);
    } else {
      const xs = respondents.map((r) => ({ name: r.name, text: typeof r.answers[q.id] === "string" ? (r.answers[q.id] as string).trim() : "" })).filter((x) => x.text);
      if (xs.length) texts[q.id] = xs;
    }
  }
  return { numbers, choices, texts };
}

export type Recommendation = "ai-native" | "to-be" | "rules" | "leave";

export const RECOMMENDATIONS: Record<Recommendation, { label: string; decision: FlowDecision }> = {
  "ai-native": { label: "Redesign AI-native", decision: "redesign" },
  "to-be": { label: "Improve today's steps (To-be)", decision: "improve" },
  rules: { label: "Automate with fixed rules", decision: "improve" },
  leave: { label: "Leave for now", decision: "leave" },
};

export interface AssessmentResult {
  respondents: number;
  /** 0–1 per dimension; null when no answers feed it. */
  scores: Record<Dimension, number | null>;
  hoursPerYear: number | null;
  casesPerYear: number | null;
  /** Hands-on time ÷ lead time, 0–1; null without both figures. */
  flowEfficiency: number | null;
  /** Share of the interview answered by at least one person, 0–1. */
  coverage: number;
  recommendation: Recommendation | null;
  reasons: string[];
  cautions: string[];
  /** The ratings the flow inventory uses, from the scores. */
  flowScores: FlowScores | null;
  /** Questions where people's answers differ a lot: often where the real problem is. */
  divergent: Array<{ id: string; text: string; answers: Array<{ name: string; answer: string }> }>;
}

export const toRating = (x: number): Rating => (x >= 0.66 ? "high" : x >= 0.33 ? "medium" : "low");

const avgOf = (choices: Record<string, number>, ids: string[]) => {
  const xs = ids.map((id) => choices[id]).filter((x) => x !== undefined);
  return xs.length ? mean(xs) : null;
};

/**
 * Scores a flow from its interview answers.
 *
 *   hours / yr      = cases / month × 12 × hands-on minutes ÷ 60
 *   value           = 0.7 × clamp(log10(hours ÷ 500) ÷ log10(40)) + 0.3 × cost of delay   (500 h → 0, 20,000 h → 1)
 *   volume          = clamp(log10(cases / yr ÷ 1,000) ÷ 2)                                  (1,000 → 0, 100,000 → 1)
 *   flow efficiency = hands-on hours ÷ lead time hours
 *   waiting         = 0.5 × (1 − clamp(efficiency ÷ 0.5)) + 0.25 × handovers + 0.25 × rework
 *   agent fit       = mean(standard cases, written rules, data in systems, knowledge base, API access)
 *   evidence        = kind of work (information work 1, judgement 0.45, physical 0.1)
 *   risk            = mean(cost of a wrong decision, irreversibility, rights affected)
 *   readiness       = mean(owner, appetite, frontline involved)
 * Each dimension uses the answers it has; parts without answers are left out.
 */
export function assess(respondents: Respondent[]): AssessmentResult {
  const { numbers, choices } = combine(respondents);
  const cases = numbers.casesPerMonth !== undefined ? numbers.casesPerMonth * 12 : null;
  const hours = cases !== null && numbers.minutesPerCase !== undefined ? (cases * numbers.minutesPerCase) / 60 : null;
  const efficiency = numbers.minutesPerCase !== undefined && numbers.leadTimeHours ? clamp01(numbers.minutesPerCase / 60 / numbers.leadTimeHours) : null;

  const weighted = (parts: Array<[number | null | undefined, number]>) => {
    const have = parts.filter(([v]) => v !== null && v !== undefined) as Array<[number, number]>;
    if (!have.length) return null;
    const w = have.reduce((t, [, x]) => t + x, 0);
    return have.reduce((t, [v, x]) => t + v * x, 0) / w;
  };
  const scores: Record<Dimension, number | null> = {
    value: weighted([[hours !== null ? clamp01(Math.log10(Math.max(hours, 1) / 500) / Math.log10(40)) : null, 0.7], [choices.delayCost, 0.3]]),
    volume: cases !== null ? clamp01(Math.log10(Math.max(cases, 1) / 1000) / 2) : null,
    waiting: weighted([[efficiency !== null ? 1 - clamp01(efficiency / 0.5) : null, 0.5], [choices.handovers, 0.25], [choices.rework, 0.25]]),
    agentFit: avgOf(choices, ["standardShare", "rulesWritten", "dataDigital", "knowledge", "systemsAccess"]),
    evidence: choices.workType ?? null,
    risk: avgOf(choices, ["errorCost", "reversible", "regulated"]),
    readiness: avgOf(choices, ["owner", "appetite", "frontline"]),
  };

  const answerable = QUESTIONS.filter((q) => q.kind !== "text");
  const answered = answerable.filter((q) => numbers[q.id] !== undefined || choices[q.id] !== undefined).length;
  const coverage = answerable.length ? answered / answerable.length : 0;

  const { recommendation, reasons, cautions } = recommend(scores, choices, efficiency, coverage);
  const s = scores;
  const flowScores: FlowScores | null = s.value !== null && s.waiting !== null && s.volume !== null && s.evidence !== null
    ? { value: toRating(s.value), evidence: toRating(s.evidence), waiting: toRating(s.waiting), volume: toRating(s.volume) } : null;

  return { respondents: respondents.length, scores, hoursPerYear: hours, casesPerYear: cases, flowEfficiency: efficiency, coverage, recommendation, reasons, cautions, flowScores, divergent: divergence(respondents) };
}

const pct = (x: number) => `${x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;

/**
 * The recommendation, first rule that matches:
 *   too little answered (coverage < 50%)                       → none yet
 *   value < 0.3                                                → leave
 *   standard ≥ 0.9, rules ≥ 0.9, data in systems ≥ 0.9, waiting < 0.4 → rules
 *   risk ≥ 0.75 and agent fit < 0.5                            → to-be (people keep deciding, with AI help)
 *   value ≥ 0.45, waiting ≥ 0.45, agent fit ≥ 0.4, evidence ≥ 0.45 → ai-native
 *   value ≥ 0.3                                                → to-be
 * Cautions: readiness < 0.4 (ownership first), risk ≥ 0.6 (human checkpoints, EU AI Act),
 * agent fit < 0.4 with an AI-native or To-be recommendation (data and rules first).
 */
export function recommend(s: Record<Dimension, number | null>, choices: Record<string, number>, efficiency: number | null, coverage: number): { recommendation: Recommendation | null; reasons: string[]; cautions: string[] } {
  const reasons: string[] = [];
  const cautions: string[] = [];
  const v = (d: Dimension) => s[d] ?? 0;
  if (coverage < 0.5) return { recommendation: null, reasons: ["Answer at least half of the interview to get a recommendation."], cautions };

  let rec: Recommendation;
  if (v("value") < 0.3) {
    rec = "leave"; reasons.push("The prize is small: few hours a year go into the flow, and delays cost little.");
  } else if ((choices.standardShare ?? 0) >= 0.9 && (choices.rulesWritten ?? 0) >= 0.9 && (choices.dataDigital ?? 0) >= 0.9 && v("waiting") < 0.4) {
    rec = "rules"; reasons.push("Nearly all cases are standard, the rules are written down and the data is in systems: fixed rules or workflow automation do it cheaper and more predictably than an agent.");
  } else if (v("risk") >= 0.75 && v("agentFit") < 0.5) {
    rec = "to-be"; reasons.push("Wrong decisions are costly and hard to undo, and the work doesn't suit agents yet: keep people deciding and give them AI help in today's steps.");
  } else if (v("value") >= 0.45 && v("waiting") >= 0.45 && v("agentFit") >= 0.4 && v("evidence") >= 0.45) {
    rec = "ai-native";
    reasons.push("A large prize where most of the lead time is waiting and handovers: redesigning the whole flow around its decisions gains far more than speeding up steps.");
    if (efficiency !== null) reasons.push(`Hands-on work is ${pct(efficiency)} of the lead time; the rest is waiting.`);
    reasons.push("Much of the work is information work with standard cases, which agents do well.");
  } else {
    rec = "to-be"; reasons.push("There is value, but the flow isn't dominated by waiting or doesn't suit agents enough to redraw it: improve today's steps with AI.");
  }
  if (s.readiness !== null && s.readiness < 0.4) cautions.push("Ownership and buy-in are weak. Name one owner for the whole flow and involve the people doing the work before building anything.");
  if (s.risk !== null && s.risk >= 0.6) cautions.push("Mistakes are costly: design human checkpoints, amount limits and audit trails, and check whether the EU AI Act's high-risk rules apply.");
  if ((rec === "ai-native" || rec === "to-be") && s.agentFit !== null && s.agentFit < 0.4) cautions.push("Write down the rules and make the data reachable first: agents can only act on what they can read.");
  return { recommendation: rec, reasons, cautions };
}

/** Questions where respondents disagree: choice scores at least 0.5 apart, or numbers a factor 2 apart. */
export function divergence(respondents: Respondent[]): AssessmentResult["divergent"] {
  if (respondents.length < 2) return [];
  const out: AssessmentResult["divergent"] = [];
  for (const q of QUESTIONS) {
    if (q.kind === "text") continue;
    const given = respondents.filter((r) => r.answers[q.id] !== undefined && r.answers[q.id] !== "");
    if (given.length < 2) continue;
    let spread = false;
    if (q.kind === "choice") {
      const xs = given.map((r) => choiceScore(q, r.answers[q.id])).filter((x): x is number => x !== null);
      spread = xs.length >= 2 && Math.max(...xs) - Math.min(...xs) >= 0.5;
    } else {
      const xs = given.map((r) => num(r.answers[q.id])).filter((x): x is number => x !== null);
      spread = xs.length >= 2 && Math.min(...xs) > 0 ? Math.max(...xs) / Math.min(...xs) >= 2 : xs.length >= 2 && Math.max(...xs) > 0 && Math.min(...xs) === 0;
    }
    if (spread) out.push({ id: q.id, text: q.text, answers: given.map((r) => ({ name: r.name, answer: formatAnswer(q, r.answers[q.id]) })) });
  }
  return out;
}

export function formatAnswer(q: Question, a: number | string | undefined): string {
  if (a === undefined || a === "") return "–";
  if (q.kind === "choice") return typeof a === "number" && q.options?.[a] ? q.options[a].label : "–";
  if (q.kind === "number") return typeof a === "number" ? `${a.toLocaleString("en-US")}${q.unit ? ` ${q.unit}` : ""}` : "–";
  return String(a);
}

/** Drops unknown questions and invalid values, so stored answers are always usable. */
export function cleanAnswers(a: Answers): Answers {
  const out: Answers = {};
  for (const [id, v] of Object.entries(a)) {
    const q = BY_ID.get(id);
    if (!q) continue;
    if (q.kind === "choice" && choiceScore(q, v) !== null) out[id] = v;
    else if (q.kind === "number" && num(v) !== null) out[id] = Math.min(v as number, q.max ?? Number.MAX_SAFE_INTEGER);
    else if (q.kind === "text" && typeof v === "string" && v.trim()) out[id] = v.trim().slice(0, 1000);
  }
  return out;
}

export const question = (id: string) => BY_ID.get(id);

/** Claude's reading of a flow's documents and interview answers. Advisory: people decide. */
export interface FlowAnalysis {
  summary: string;
  /** Claude's rating per dimension, with the evidence it rests on (a quote or a reference to an answer). */
  ratings: Array<{ dimension: Dimension; rating: Rating; evidence: string }>;
  /** Where the documents and the answers disagree. */
  contradictions: string[];
  /** What to ask next, and why. */
  gaps: Array<{ question: string; why: string }>;
  /** A first idea of the AI-native design, to test in a workshop. */
  hypothesis: {
    outcome: string;
    decisions: Array<{ question: string; lane: "agent" | "human" | "system"; why: string }>;
    removed: string[];
  };
}

export const DIMENSIONS: Array<{ id: Dimension; label: string; help: string }> = [
  { id: "value", label: "Value", help: "Hours a year in the flow and what delays cost" },
  { id: "volume", label: "Volume", help: "Cases a year" },
  { id: "waiting", label: "Waiting", help: "Share of lead time spent waiting, handovers, rework" },
  { id: "agentFit", label: "Agent fit", help: "Standard cases, written rules, reachable data" },
  { id: "evidence", label: "Evidence", help: "How well this kind of work suits AI" },
  { id: "risk", label: "Risk", help: "Cost and reversibility of mistakes, rights affected (higher is riskier)" },
  { id: "readiness", label: "Readiness", help: "Owner, appetite, frontline involvement" },
];

const LANE_LABEL = { agent: "AI agent", human: "Person", system: "System" } as const;

/** The analysis's AI-native hypothesis as notes for the AI-native proposal. */
export function hypothesisNotes(flowName: string, a: FlowAnalysis): string {
  const h = a.hypothesis;
  const lines = [
    `From the assessment of ${flowName}:`,
    h.outcome && `Outcome: ${h.outcome}`,
    h.decisions.length > 0 && `Key decisions:\n${h.decisions.map((d) => `- ${d.question} (${LANE_LABEL[d.lane]}): ${d.why}`).join("\n")}`,
    h.removed.length > 0 && `Should disappear: ${h.removed.join("; ")}`,
  ];
  return lines.filter(Boolean).join("\n").slice(0, 20000);
}
