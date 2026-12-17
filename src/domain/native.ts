/**
 * AI-native redesign: the process rebuilt around decisions and an outcome, not today's steps.
 *
 * As-is and To-be describe the same steps with more or less automation. An AI-native design
 * starts from the outcome the customer wants and the decisions needed to reach it. Each
 * decision sits in a lane (person, AI agent or system), has a confidence threshold above which
 * the agent acts alone, a hand-over target for the rest, and guardrails.
 *
 * Value is computed per decision and compared like for like with today's steps:
 * the same volume, cost per hour, oversight share, AI cost per step and fixed cost.
 * Nothing here is specific to a process; templates supply example designs.
 */
import type { Assumptions, AutonomyLevel, ValueCase } from "./types";

export type NativeLane = "human" | "agent" | "system";

/** The confidence threshold the per-decision figures are entered at. */
export const REFERENCE_CONFIDENCE = 85;
export const MIN_CONFIDENCE = 50;
export const MAX_CONFIDENCE = 99;
const MAX_ALONE = 0.98;
const MAX_ERROR = 0.5;

export interface NativeDecision {
  id: string;
  /** The decision as a question, e.g. "Can we answer or fix it now?" */
  question: string;
  lane: NativeLane;
  /** Autonomy for agent decisions: L3 acts and escalates, L4 acts alone. */
  level: AutonomyLevel;
  /** Agent acts alone when its confidence is at or above this, 50–99. */
  confidence: number;
  /** Largest amount the agent may commit on its own, in the workspace currency; null for none. */
  limit: number | null;
  inputs: string;
  /** Plain-language condition for acting alone. */
  actsAloneWhen: string;
  /** Decision that takes the cases this one doesn't handle alone. */
  handoverTo: string | null;
  guardrails: string;
  output: string;
  /** Share of all cases that reach this decision, 0–100. Ignored when other decisions hand over to it. */
  caseShare: number;
  /** Percent handled without a person at the reference confidence (85%). Agents only. */
  aloneAtReference: number;
  /** Minutes a person spends when they make this decision. */
  minutesIfManual: number;
  /** Extra wrong decisions compared with a person, percent of the decisions taken alone, at the reference confidence. */
  errorRateAtReference: number;
  /** Cost of one wrong decision, in the workspace currency. */
  errorCost: number;
  /** Horizontal position on the canvas; also the order. */
  x: number;
  /** Decisions that follow this one. */
  next: string[];
}

export interface NativeTrigger {
  id: string;
  label: string;
  /** Decisions the trigger starts. */
  next: string[];
}

export interface NativeMeasure {
  label: string;
  target: string;
}

export interface NativeDesign {
  /** The outcome the design is built around, in the customer's terms. */
  outcome: string;
  measures: NativeMeasure[];
  triggers: NativeTrigger[];
  decisions: NativeDecision[];
  /** Today's steps or waits that no longer exist. */
  removed: string[];
  /** Who made the current version: Claude's proposal or people. */
  source: "ai" | "manual" | "template";
  /** When true, the value case and baseline use the AI-native net value instead of the To-be. */
  useForValueCase: boolean;
}

export interface DecisionValue {
  decision: NativeDecision;
  /** Decisions per year. */
  volume: number;
  /** Share taken without a person, 0–1. */
  alone: number;
  /** Extra wrong-decision rate among those taken alone, 0–1. */
  errorRate: number;
  /** Hours people spend on this decision per year. */
  peopleHours: number;
  aiCost: number;
  errorCost: number;
  /** Wrong decisions per year. */
  wrong: number;
  /** Value against a person making this decision every time, after oversight, AI and errors. */
  contribution: number;
  /** True when the volume comes from hand-overs rather than its own case share. */
  fromHandover: boolean;
}

export interface NativeValue {
  decisions: DecisionValue[];
  casesPerYear: number;
  peopleHours: number;
  hoursReleased: number;
  labourBenefit: number;
  oversightCost: number;
  aiCost: number;
  errorCost: number;
  fixedCost: number;
  net: number;
  low: number;
  high: number;
  /** Share of cases no person touches, 0–1. */
  endToEnd: number;
  /** People minutes per case. */
  peopleMinutesPerCase: number;
  /** Total cost per case: people, oversight, AI, errors and fixed cost. */
  costPerCase: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Share an agent takes alone at a threshold: a stricter threshold hands more over. */
export function aloneShare(d: Pick<NativeDecision, "lane" | "aloneAtReference" | "confidence">): number {
  if (d.lane === "system") return 1;
  if (d.lane === "human") return 0;
  return clamp((d.aloneAtReference / 100) * (1 - 0.02 * (d.confidence - REFERENCE_CONFIDENCE)), 0, MAX_ALONE);
}

/** Extra error rate among decisions taken alone: a looser threshold lets more mistakes through. */
export function errorShare(d: Pick<NativeDecision, "lane" | "errorRateAtReference" | "confidence">): number {
  if (d.lane === "human") return 0;
  if (d.lane === "system") return clamp(d.errorRateAtReference / 100, 0, MAX_ERROR);
  return clamp((d.errorRateAtReference / 100) * (1 + 0.08 * (REFERENCE_CONFIDENCE - d.confidence)), 0, MAX_ERROR);
}

/**
 * Value of an AI-native design, like for like with today's process.
 *
 *   volume_d        = cases/yr × case share_d, or Σ hand-overs into d when other decisions hand over to it
 *   alone_d         = agent: clamp(alone@85 × (1 − 0.02 × (c − 85)), 0, 0.98) · system 1 · person 0
 *   error_d         = agent: clamp(err@85 × (1 + 0.08 × (85 − c)), 0, 0.5) · system err · person 0
 *   people hours    = Σ volume_d × (1 − alone_d) × minutes_d / 60, skipping the share an agent hands over
 *                     (that time is counted at the decision that takes it)
 *   hours released  = today's hours (same volume) − people hours
 *   labour benefit  = hours released × cost per hour; oversight = max(0, labour × oversight share)
 *   AI cost         = Σ agent decisions volume_d × AI cost per step and case
 *   error cost      = Σ volume_d × alone_d × error_d × cost of a wrong decision
 *   net             = labour − oversight − AI − errors − fixed cost
 *   end to end      = Π agents (1 − share_d × (1 − alone_d)) × Π people not fed by hand-overs (1 − share_d)
 */
export function computeNativeValue(design: NativeDesign, a: Assumptions, asIsHours: number): NativeValue {
  const casesPerYear = a.casesPerMonth * 12;
  const byId = new Map(design.decisions.map((d) => [d.id, d]));
  const handoverTargets = new Set(design.decisions.filter((d) => d.lane !== "human" && d.handoverTo && byId.has(d.handoverTo) && d.handoverTo !== d.id).map((d) => d.handoverTo as string));
  const handoverIn = new Map<string, number>();
  for (const d of design.decisions) {
    if (d.lane === "human" || !d.handoverTo || !handoverTargets.has(d.handoverTo)) continue;
    const vol = handoverTargets.has(d.id) ? 0 : (casesPerYear * clamp(d.caseShare, 0, 100)) / 100;
    handoverIn.set(d.handoverTo, (handoverIn.get(d.handoverTo) ?? 0) + vol * (1 - aloneShare(d)));
  }

  const oversightRate = a.oversightShare / 100;
  const decisions: DecisionValue[] = design.decisions.map((d) => {
    const fromHandover = handoverTargets.has(d.id);
    const volume = fromHandover ? (handoverIn.get(d.id) ?? 0) : (casesPerYear * clamp(d.caseShare, 0, 100)) / 100;
    const alone = aloneShare(d);
    const err = errorShare(d);
    const minutes = Math.max(0, d.minutesIfManual);
    const handsOver = d.lane !== "human" && !!d.handoverTo && handoverTargets.has(d.handoverTo);
    const peopleHours = handsOver ? 0 : (volume * (1 - alone) * minutes) / 60;
    const aiCost = d.lane === "agent" ? volume * a.aiCostPerStepCase : 0;
    const wrong = volume * alone * err;
    const errorCost = wrong * Math.max(0, d.errorCost);
    const saved = (volume * minutes) / 60 - (handsOver ? (volume * (1 - alone) * minutes) / 60 : peopleHours);
    const contribution = saved * a.costPerHour * (1 - oversightRate) - aiCost - errorCost;
    return { decision: d, volume, alone, errorRate: err, peopleHours, aiCost, errorCost, wrong, contribution, fromHandover };
  });

  const peopleHours = decisions.reduce((t, v) => t + v.peopleHours, 0);
  const hoursReleased = asIsHours - peopleHours;
  const labourBenefit = hoursReleased * a.costPerHour;
  const oversightCost = Math.max(0, labourBenefit * oversightRate);
  const aiCost = decisions.reduce((t, v) => t + v.aiCost, 0);
  const errorCost = decisions.reduce((t, v) => t + v.errorCost, 0);
  const fixedCost = a.fixedCostPerYear;
  const net = labourBenefit - oversightCost - aiCost - errorCost - fixedCost;
  const spread = Math.abs(labourBenefit);

  let endToEnd = design.decisions.length ? 1 : 0;
  for (const v of decisions) {
    const s = clamp(v.decision.caseShare, 0, 100) / 100;
    if (v.decision.lane === "agent" && !v.fromHandover) endToEnd *= 1 - s * (1 - v.alone);
    if (v.decision.lane === "human" && !v.fromHandover) endToEnd *= 1 - s;
  }

  const total = peopleHours * a.costPerHour + oversightCost + aiCost + errorCost + fixedCost;
  return {
    decisions, casesPerYear, peopleHours, hoursReleased, labourBenefit, oversightCost, aiCost, errorCost, fixedCost, net,
    low: net - 0.25 * spread, high: net + 0.15 * spread, endToEnd,
    peopleMinutesPerCase: casesPerYear ? (peopleHours * 60) / casesPerYear : 0,
    costPerCase: casesPerYear ? total / casesPerYear : 0,
  };
}

export interface DesignComparison {
  key: "as-is" | "to-be" | "ai-native";
  label: string;
  net: number;
  peopleMinutesPerCase: number;
  /** Share of cases no person touches, 0–1; null when the design doesn't model it. */
  endToEnd: number | null;
  costPerCase: number;
  hoursReleased: number;
}

/** Today, the To-be and the AI-native design on the same volume and assumptions. */
export function compareDesigns(toBe: ValueCase, native: NativeValue | null, a: Assumptions): DesignComparison[] {
  const cases = a.casesPerMonth * 12;
  const perCase = (v: number) => (cases ? v / cases : 0);
  const toBeHours = toBe.asIsHours - toBe.hoursReleased;
  // The To-be is end to end only for cases where every step it touches runs without a person.
  const toBeE2E = toBe.steps
    .filter((s) => s.status !== "removed")
    .reduce((t, s) => t * (1 - ((s.step.caseShare ?? 100) / 100) * (1 - (s.lane === "human" ? 0 : s.automatedShare))), toBe.steps.length ? 1 : 0);
  const rows: DesignComparison[] = [
    { key: "as-is", label: "As-is", net: 0, peopleMinutesPerCase: perCase(toBe.asIsHours * 60), endToEnd: 0, costPerCase: perCase(toBe.asIsHours * a.costPerHour), hoursReleased: 0 },
    {
      key: "to-be", label: "To-be", net: toBe.net, peopleMinutesPerCase: perCase(toBeHours * 60), endToEnd: toBeE2E,
      costPerCase: perCase(toBeHours * a.costPerHour + toBe.oversightCost + toBe.aiCost + toBe.fixedCost), hoursReleased: toBe.hoursReleased,
    },
  ];
  if (native) rows.push({ key: "ai-native", label: "AI-native", net: native.net, peopleMinutesPerCase: native.peopleMinutesPerCase, endToEnd: native.endToEnd, costPerCase: native.costPerCase, hoursReleased: native.hoursReleased });
  return rows;
}

/** A fresh decision with neutral numbers, placed after the others. */
export function newDecision(design: NativeDesign, lane: NativeLane = "agent"): NativeDecision {
  const ids = new Set(design.decisions.map((d) => d.id));
  let n = design.decisions.length + 1;
  while (ids.has(`d${n}`)) n++;
  return {
    id: `d${n}`, question: "New decision?", lane, level: lane === "agent" ? 3 : lane === "system" ? 4 : 0,
    confidence: REFERENCE_CONFIDENCE, limit: null, inputs: "", actsAloneWhen: "", handoverTo: null, guardrails: "", output: "",
    caseShare: 100, aloneAtReference: lane === "agent" ? 70 : 0, minutesIfManual: 1, errorRateAtReference: lane === "agent" ? 1 : 0, errorCost: 0,
    x: Math.max(0, ...design.decisions.map((d) => d.x)) + 220, next: [],
  };
}

/** Removes a decision and every reference to it. */
export function removeDecision(design: NativeDesign, id: string): NativeDesign {
  return {
    ...design,
    decisions: design.decisions.filter((d) => d.id !== id).map((d) => ({ ...d, next: d.next.filter((x) => x !== id), handoverTo: d.handoverTo === id ? null : d.handoverTo })),
    triggers: design.triggers.map((t) => ({ ...t, next: t.next.filter((x) => x !== id) })),
  };
}

/** Keeps a design consistent: known ids only, no self-links, numbers in range. Used on every save. */
export function normaliseDesign(design: NativeDesign): NativeDesign {
  const seen = new Set<string>();
  const decisions = design.decisions.filter((d) => d.id && !seen.has(d.id) && seen.add(d.id));
  const ids = new Set(decisions.map((d) => d.id));
  const nextOf = (from: string, xs: string[]) => [...new Set(xs)].filter((x) => ids.has(x) && x !== from);
  return {
    ...design,
    decisions: decisions.map((d) => ({
      ...d,
      level: (d.lane === "human" ? 0 : d.lane === "system" ? 4 : clamp(Math.round(d.level), 1, 4)) as AutonomyLevel,
      confidence: clamp(Math.round(d.confidence), MIN_CONFIDENCE, MAX_CONFIDENCE),
      caseShare: clamp(d.caseShare, 0, 100),
      aloneAtReference: clamp(d.aloneAtReference, 0, 100),
      minutesIfManual: clamp(d.minutesIfManual, 0, 1440),
      errorRateAtReference: clamp(d.errorRateAtReference, 0, 50),
      errorCost: Math.max(0, Number.isFinite(d.errorCost) ? d.errorCost : 0),
      limit: d.limit === null || !Number.isFinite(d.limit) ? null : Math.max(0, d.limit),
      x: Math.max(0, Math.round(d.x)),
      handoverTo: d.handoverTo && ids.has(d.handoverTo) && d.handoverTo !== d.id ? d.handoverTo : null,
      next: nextOf(d.id, d.next),
    })),
    triggers: design.triggers.filter((t) => t.id && !ids.has(t.id)).map((t) => ({ ...t, next: nextOf(t.id, t.next) })),
  };
}
