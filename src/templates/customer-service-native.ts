import type { NativeDecision, NativeDesign } from "@/domain/native";

/**
 * Example AI-native design for the customer service template. A starting point to adjust with
 * each customer; the percentages and costs are example figures, not benchmarks.
 */
const d = (x: Omit<NativeDecision, "confidence" | "limit" | "next" | "handoverTo"> & Partial<Pick<NativeDecision, "confidence" | "limit" | "next" | "handoverTo">>): NativeDecision => ({
  confidence: 85, limit: null, next: [], handoverTo: null, ...x,
});

export const customerServiceNative: NativeDesign = {
  outcome: "The customer's issue is resolved and they know it, or it is prevented before they have to ask.",
  measures: [
    { label: "Time to resolution", target: "Median under 2 h" },
    { label: "Resolved end to end", target: "70% without a person" },
    { label: "Customer satisfaction", target: "CSAT 4.4 or higher" },
    { label: "Cost per resolved case", target: "Under 25 kr" },
  ],
  triggers: [
    { id: "t-contact", label: "Customer contact", next: ["who"] },
    { id: "t-signal", label: "Proactive signal", next: ["who"] },
  ],
  decisions: [
    d({
      id: "who", question: "Who is it, and what's needed?", lane: "agent", level: 4,
      inputs: "Message, channel, customer record, order history", actsAloneWhen: "The customer is verified and the need is clear",
      guardrails: "Never guesses identity; asks one clarifying question at most", output: "Verified customer and a classified need",
      caseShare: 100, aloneAtReference: 96, minutesIfManual: 3.5, errorRateAtReference: 0.3, errorCost: 150, x: 0, next: ["fix"],
      handoverTo: "specialist",
    }),
    d({
      id: "fix", question: "Can we answer or fix it now?", lane: "agent", level: 4,
      inputs: "Need, knowledge base, policies, earlier cases", actsAloneWhen: "A known answer or fix exists and confidence is at the threshold",
      guardrails: "Answers only from approved sources; cites the source", output: "Answer, or a proposed action",
      caseShare: 100, aloneAtReference: 85, minutesIfManual: 6, errorRateAtReference: 0.5, errorCost: 350, x: 220, next: ["policy", "tell"],
      handoverTo: "specialist",
    }),
    d({
      id: "policy", question: "May we act within policy?", lane: "agent", level: 3, limit: 2000,
      inputs: "Proposed action, amount, customer value, policy rules", actsAloneWhen: "Within policy and under the amount limit",
      guardrails: "Hard amount limit; every action is logged and reversible", output: "Approved action",
      caseShare: 35, aloneAtReference: 85, minutesIfManual: 2, errorRateAtReference: 0.4, errorCost: 900, x: 440, next: ["execute"],
      handoverTo: "specialist",
    }),
    d({
      id: "execute", question: "Execute in order system", lane: "system", level: 4,
      inputs: "Approved action", actsAloneWhen: "Always", guardrails: "Same rules and audit trail as manual changes", output: "Refund, replacement or change carried out",
      caseShare: 35, aloneAtReference: 100, minutesIfManual: 1.5, errorRateAtReference: 0, errorCost: 0, x: 660, next: ["tell"],
    }),
    d({
      id: "tell", question: "Tell the customer", lane: "agent", level: 4,
      inputs: "Outcome, customer's channel and language", actsAloneWhen: "Always, in the customer's own channel",
      guardrails: "Tone and wording checks; no promises beyond policy", output: "Message to the customer",
      caseShare: 100, aloneAtReference: 97, minutesIfManual: 1, errorRateAtReference: 0.2, errorCost: 100, x: 880, next: ["confirmed"],
    }),
    d({
      id: "confirmed", question: "Resolved and confirmed?", lane: "agent", level: 4,
      inputs: "Customer reply, system status", actsAloneWhen: "The customer confirms, or there is no reply within 48 h and the system shows the fix",
      guardrails: "Reopens on any negative reply", output: "Closed case, or a reopened one",
      caseShare: 100, aloneAtReference: 92, minutesIfManual: 1, errorRateAtReference: 0.3, errorCost: 200, x: 1100, next: ["knowledge", "review"],
    }),
    d({
      id: "specialist", question: "Specialist decides", lane: "human", level: 0,
      inputs: "Case summary, the agent's proposal and its confidence", actsAloneWhen: "Exceptions: outside policy, unclear or sensitive",
      guardrails: "Sees why the agent handed over", output: "Decision, fed back to the agent",
      caseShare: 0, aloneAtReference: 0, minutesIfManual: 5, errorRateAtReference: 0, errorCost: 0, x: 440, next: ["tell"],
    }),
    d({
      id: "review", question: "Quality review", lane: "human", level: 0,
      inputs: "Sample of closed cases", actsAloneWhen: "5% sample, plus all low-confidence closures",
      guardrails: "Findings change prompts, policies or knowledge", output: "Feedback and corrections",
      caseShare: 5, aloneAtReference: 0, minutesIfManual: 4, errorRateAtReference: 0, errorCost: 0, x: 1320,
    }),
    d({
      id: "knowledge", question: "Update knowledge", lane: "system", level: 4,
      inputs: "New answers and specialist decisions", actsAloneWhen: "Always, after review", guardrails: "Changes are versioned", output: "Updated knowledge base",
      caseShare: 10, aloneAtReference: 100, minutesIfManual: 2, errorRateAtReference: 0, errorCost: 0, x: 1320,
    }),
  ],
  removed: ["Separate identify step", "Triage queue", "Manual close notes", "Waiting for a person"],
  source: "template",
  useForValueCase: false,
};
