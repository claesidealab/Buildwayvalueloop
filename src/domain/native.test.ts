import { describe, expect, it } from "vitest";
import { aloneShare, compareDesigns, computeNativeValue, errorShare, newDecision, normaliseDesign, removeDecision, type NativeDecision, type NativeDesign } from "./native";
import { computeValueCase } from "./value-model";
import { customerService as cs } from "@/templates/customer-service";
import { customerServiceNative } from "@/templates/customer-service-native";
import type { Assumptions } from "./types";

const a: Assumptions = { casesPerMonth: 1000, costPerHour: 600, agentQuality: 80, oversightShare: 10, aiCostPerStepCase: 0.5, fixedCostPerYear: 100_000 };

const dec = (x: Partial<NativeDecision> & Pick<NativeDecision, "id" | "lane">): NativeDecision => ({
  question: x.id, level: x.lane === "agent" ? 4 : x.lane === "system" ? 4 : 0, confidence: 85, limit: null, inputs: "", actsAloneWhen: "", handoverTo: null,
  guardrails: "", output: "", caseShare: 100, aloneAtReference: 0, minutesIfManual: 0, errorRateAtReference: 0, errorCost: 0, x: 0, next: [], ...x,
});
const design = (decisions: NativeDecision[]): NativeDesign => ({ outcome: "", measures: [], triggers: [], decisions, removed: [], source: "manual", useForValueCase: false });

describe("aloneShare and errorShare", () => {
  it("use the entered figures at the reference confidence", () => {
    expect(aloneShare({ lane: "agent", aloneAtReference: 80, confidence: 85 })).toBeCloseTo(0.8);
    expect(errorShare({ lane: "agent", errorRateAtReference: 2, confidence: 85 })).toBeCloseTo(0.02);
  });
  it("hand more over and make fewer mistakes at a stricter threshold", () => {
    expect(aloneShare({ lane: "agent", aloneAtReference: 80, confidence: 95 })).toBeCloseTo(0.8 * 0.8);
    expect(errorShare({ lane: "agent", errorRateAtReference: 2, confidence: 95 })).toBeCloseTo(0.02 * 0.2);
    expect(aloneShare({ lane: "agent", aloneAtReference: 90, confidence: 50 })).toBe(0.98);
    expect(errorShare({ lane: "agent", errorRateAtReference: 2, confidence: 50 })).toBeCloseTo(0.02 * 3.8);
  });
  it("treat people and systems as fixed", () => {
    expect(aloneShare({ lane: "human", aloneAtReference: 90, confidence: 50 })).toBe(0);
    expect(aloneShare({ lane: "system", aloneAtReference: 0, confidence: 50 })).toBe(1);
    expect(errorShare({ lane: "human", errorRateAtReference: 5, confidence: 50 })).toBe(0);
  });
});

describe("computeNativeValue", () => {
  it("matches a hand calculation with a hand-over", () => {
    const d = design([
      dec({ id: "answer", lane: "agent", aloneAtReference: 80, minutesIfManual: 6, errorRateAtReference: 1, errorCost: 500, handoverTo: "expert" }),
      dec({ id: "expert", lane: "human", minutesIfManual: 10, caseShare: 0 }),
      dec({ id: "review", lane: "human", minutesIfManual: 3, caseShare: 10 }),
    ]);
    const v = computeNativeValue(d, a, 2000);
    // 12,000 cases: 20% handed over → 2,400 × 10 min = 400 h; review 1,200 × 3 min = 60 h
    expect(v.decisions[1].volume).toBeCloseTo(2400);
    expect(v.decisions[1].fromHandover).toBe(true);
    expect(v.decisions[0].peopleHours).toBe(0);
    expect(v.peopleHours).toBeCloseTo(460);
    expect(v.hoursReleased).toBeCloseTo(1540);
    expect(v.labourBenefit).toBeCloseTo(1540 * 600);
    expect(v.oversightCost).toBeCloseTo(1540 * 60);
    expect(v.aiCost).toBeCloseTo(12_000 * 0.5);
    expect(v.errorCost).toBeCloseTo(12_000 * 0.8 * 0.01 * 500);
    expect(v.net).toBeCloseTo(1540 * 540 - 6000 - 48_000 - 100_000);
    // End to end: 80% pass the agent alone, the review touches 10%
    expect(v.endToEnd).toBeCloseTo(0.8 * 0.9);
    expect(v.peopleMinutesPerCase).toBeCloseTo((460 * 60) / 12_000);
    expect(v.costPerCase).toBeCloseTo((460 * 600 + 1540 * 60 + 6000 + 48_000 + 100_000) / 12_000);
  });

  it("counts the time an agent leaves when nobody takes its hand-overs", () => {
    const v = computeNativeValue(design([dec({ id: "a", lane: "agent", aloneAtReference: 50, minutesIfManual: 4 })]), a, 0);
    expect(v.peopleHours).toBeCloseTo((12_000 * 0.5 * 4) / 60);
  });

  it("raises value as the threshold loosens until errors outweigh it", () => {
    const at = (c: number) => computeNativeValue(design([dec({ id: "a", lane: "agent", confidence: c, aloneAtReference: 80, minutesIfManual: 5, errorRateAtReference: 2, errorCost: 300 })]), a, 1000).net;
    expect(at(85)).toBeGreaterThan(at(95));
    expect(at(60)).toBeLessThan(at(85));
  });

  it("gives the customer service example more value than its To-be, on the same assumptions", () => {
    const toBe = computeValueCase(cs.steps, cs.defaultDesign, cs.defaultAssumptions);
    const v = computeNativeValue(customerServiceNative, cs.defaultAssumptions, toBe.asIsHours);
    expect(v.net).toBeGreaterThan(toBe.net);
    expect(v.peopleMinutesPerCase).toBeLessThan(3);
    expect(v.endToEnd).toBeGreaterThan(0.5);
    expect(v.endToEnd).toBeLessThan(0.9);
  });
});

describe("compareDesigns", () => {
  it("puts today, the To-be and the AI-native design on one volume", () => {
    const toBe = computeValueCase(cs.steps, cs.defaultDesign, cs.defaultAssumptions);
    const native = computeNativeValue(customerServiceNative, cs.defaultAssumptions, toBe.asIsHours);
    const [today, tb, ai] = compareDesigns(toBe, native, cs.defaultAssumptions);
    expect(today.net).toBe(0);
    expect(today.peopleMinutesPerCase).toBeCloseTo(10.95);
    expect(today.costPerCase).toBeCloseTo(10.95 / 60 * 420);
    expect(tb.peopleMinutesPerCase).toBeCloseTo(10.95 - 8.2525);
    expect(tb.net).toBe(toBe.net);
    expect(ai.net).toBe(native.net);
    expect(ai.costPerCase).toBeLessThan(tb.costPerCase);
    expect(compareDesigns(toBe, null, cs.defaultAssumptions)).toHaveLength(2);
  });
});

describe("editing", () => {
  it("normalises ids, links and ranges", () => {
    const d = normaliseDesign({
      ...design([
        dec({ id: "a", lane: "agent", level: 0, confidence: 120, caseShare: 140, next: ["a", "b", "b", "zz"], handoverTo: "a" }),
        dec({ id: "a", lane: "human" }),
        dec({ id: "b", lane: "human", level: 3 }),
      ]),
      triggers: [{ id: "t", label: "Start", next: ["a", "nope"] }, { id: "b", label: "clash", next: [] }],
    });
    expect(d.decisions.map((x) => x.id)).toEqual(["a", "b"]);
    expect(d.decisions[0]).toMatchObject({ level: 1, confidence: 99, caseShare: 100, next: ["b"], handoverTo: null });
    expect(d.decisions[1].level).toBe(0);
    expect(d.triggers).toEqual([{ id: "t", label: "Start", next: ["a"] }]);
  });

  it("removes a decision and every link to it, and adds new ones after the rest", () => {
    const d = removeDecision(customerServiceNative, "specialist");
    expect(d.decisions.some((x) => x.handoverTo === "specialist" || x.next.includes("specialist"))).toBe(false);
    const n = newDecision(customerServiceNative);
    expect(customerServiceNative.decisions.some((x) => x.id === n.id)).toBe(false);
    expect(n.x).toBeGreaterThan(Math.max(...customerServiceNative.decisions.map((x) => x.x)));
  });
});
