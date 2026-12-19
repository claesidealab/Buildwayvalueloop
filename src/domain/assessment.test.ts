import { describe, expect, it } from "vitest";
import { QUESTIONS, assess, cleanAnswers, combine, divergence, formatAnswer, hypothesisNotes, question, toRating, type Answers, type Respondent } from "./assessment";

/** An information-heavy flow with long waits: should be redesigned AI-native. */
const waitingFlow: Answers = {
  casesPerMonth: 5000, minutesPerCase: 12, delayCost: 2, leadTimeHours: 48, handovers: 2, rework: 1,
  standardShare: 1, rulesWritten: 1, workType: 2, dataDigital: 1, knowledge: 1, systemsAccess: 1,
  errorCost: 1, reversible: 0, regulated: 0, owner: 2, appetite: 1, frontline: 1,
  outcome: "The customer's issue is solved", keyDecisions: "Who is the customer, what is the fix",
};
const r = (name: string, answers: Answers, role = "Process owner"): Respondent => ({ name, role, answers });

describe("questions", () => {
  it("have unique ids and valid choices", () => {
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) {
      if (q.kind === "choice") {
        expect(q.options!.length).toBeGreaterThanOrEqual(2);
        for (const o of q.options!) expect(o.score).toBeGreaterThanOrEqual(0), expect(o.score).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("assess", () => {
  it("matches a hand calculation and recommends an AI-native redesign", () => {
    const res = assess([r("Ana", waitingFlow)]);
    expect(res.hoursPerYear).toBe(12_000);
    expect(res.casesPerYear).toBe(60_000);
    expect(res.flowEfficiency).toBeCloseTo(0.2 / 48);
    expect(res.scores.value).toBeCloseTo(0.7 * (Math.log10(24) / Math.log10(40)) + 0.3);
    expect(res.scores.volume).toBeCloseTo(Math.log10(60) / 2);
    expect(res.scores.waiting).toBeCloseTo(0.5 * (1 - (0.2 / 48) / 0.5) + 0.25 + 0.25 * 0.6);
    expect(res.scores.agentFit).toBeCloseTo(0.52);
    expect(res.scores.evidence).toBe(1);
    expect(res.scores.risk).toBeCloseTo(0.2);
    expect(res.scores.readiness).toBeCloseTo(2 / 3);
    expect(res.coverage).toBe(1);
    expect(res.recommendation).toBe("ai-native");
    expect(res.flowScores).toEqual({ value: "high", evidence: "high", waiting: "high", volume: "high" });
    expect(res.cautions).toEqual([]);
  });

  it("waits for enough answers before recommending", () => {
    const res = assess([r("Ana", { casesPerMonth: 100, minutesPerCase: 5 })]);
    expect(res.recommendation).toBeNull();
    expect(res.scores.waiting).toBeNull();
    expect(res.flowScores).toBeNull();
  });

  it("leaves small flows alone", () => {
    expect(assess([r("Ana", { ...waitingFlow, casesPerMonth: 20, minutesPerCase: 10, delayCost: 0 })]).recommendation).toBe("leave");
  });

  it("recommends fixed rules for standard, rule-bound flows with little waiting", () => {
    const res = assess([r("Ana", { ...waitingFlow, standardShare: 2, rulesWritten: 2, dataDigital: 2, leadTimeHours: 0.25, handovers: 0, rework: 0 })]);
    expect(res.recommendation).toBe("rules");
  });

  it("keeps people deciding when mistakes are costly and agents fit poorly", () => {
    const res = assess([r("Ana", { ...waitingFlow, errorCost: 2, reversible: 2, regulated: 2, standardShare: 0, rulesWritten: 0, dataDigital: 0, knowledge: 0, systemsAccess: 0 })]);
    expect(res.recommendation).toBe("to-be");
    expect(res.cautions.some((c) => c.includes("EU AI Act"))).toBe(true);
    expect(res.cautions.some((c) => c.includes("Write down the rules"))).toBe(true);
  });

  it("improves today's steps when the flow isn't information work", () => {
    expect(assess([r("Ana", { ...waitingFlow, workType: 0 })]).recommendation).toBe("to-be");
  });

  it("warns when ownership is weak", () => {
    const res = assess([r("Ana", { ...waitingFlow, owner: 0, appetite: 0, frontline: 0 })]);
    expect(res.recommendation).toBe("ai-native");
    expect(res.cautions[0]).toMatch(/owner/);
  });

  it("combines people by the median", () => {
    const c = combine([r("A", { casesPerMonth: 100, handovers: 0 }), r("B", { casesPerMonth: 300, handovers: 2 }), r("C", { casesPerMonth: 1000, handovers: 2, outcome: " Fast answers " })]);
    expect(c.numbers.casesPerMonth).toBe(300);
    expect(c.choices.handovers).toBe(1);
    expect(c.texts.outcome).toEqual([{ name: "C", text: "Fast answers" }]);
  });
});

describe("divergence", () => {
  it("flags answers that differ a lot", () => {
    const d = divergence([r("Ana", waitingFlow), r("Bo", { ...waitingFlow, leadTimeHours: 8, handovers: 0, rework: 0 }, "Agent")]);
    expect(d.map((x) => x.id)).toEqual(["leadTimeHours", "handovers"]);
    expect(d[1].answers).toEqual([{ name: "Ana", answer: "Four or more" }, { name: "Bo", answer: "One" }]);
  });
  it("needs two people", () => {
    expect(divergence([r("Ana", waitingFlow)])).toEqual([]);
  });
});

describe("cleanAnswers and helpers", () => {
  it("keeps only valid answers", () => {
    expect(cleanAnswers({ casesPerMonth: -5, minutesPerCase: 12, handovers: 7, rework: 1, outcome: "  x ", nope: 1, workType: "2" })).toEqual({ minutesPerCase: 12, rework: 1, outcome: "x" });
  });
  it("formats and rates", () => {
    expect(formatAnswer(question("casesPerMonth")!, 1200)).toBe("1,200 cases / month");
    expect(formatAnswer(question("handovers")!, undefined)).toBe("–");
    expect([toRating(0.2), toRating(0.4), toRating(0.7)]).toEqual(["low", "medium", "high"]);
  });
  it("turns the hypothesis into notes for the AI-native proposal", () => {
    const n = hypothesisNotes("Support", { summary: "", ratings: [], contradictions: [], gaps: [],
      hypothesis: { outcome: "Solved", decisions: [{ question: "Who is it?", lane: "agent", why: "Lookup" }], removed: ["Triage queue", "Chasing"] } });
    expect(n).toBe("From the assessment of Support:\nOutcome: Solved\nKey decisions:\n- Who is it? (AI agent): Lookup\nShould disappear: Triage queue; Chasing");
  });
});
