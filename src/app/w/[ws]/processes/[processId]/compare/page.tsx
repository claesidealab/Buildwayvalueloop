"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useProcess } from "@/lib/useProcess";
import { useStrategy } from "@/lib/strategy-store";
import { compareDesigns, computeNativeValue } from "@/domain/native";
import { formatInt, formatMSEK } from "@/domain/value-model";
import { PageHead } from "@/components/ui";
import { NotFound } from "@/components/NotFound";

const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);

export default function ComparePage({ params }: { params: Promise<{ processId: string }> }) {
  const { processId } = use(params);
  const { process, value, loading, can, path, saveNative } = useProcess(processId);
  const strategy = useStrategy();
  const [sent, setSent] = useState<string | null>(null);
  const [scenarioId, setScenarioId] = useState<string>("");
  if (loading) return null;
  if (!process || !value) return <NotFound />;

  const native = process.native;
  const nv = native ? computeNativeValue(native, process.assumptions, value.asIsHours) : null;
  const rows = compareDesigns(value, nv, process.assumptions);
  const best = Math.max(...rows.map((r) => r.net));
  const editable = can("design.edit");
  const unit = process.unit || "case";

  // Strategy link: scenarios that include the flow this process was created from.
  const plan = strategy.plan;
  const flow = plan?.flows.find((f) => f.processId === process.id) ?? null;
  const scenarios = flow && plan ? plan.scenarios.filter((s) => s.flows.some((x) => x.flowId === flow.id)) : [];
  const chosen = scenarios.find((s) => s.id === (scenarioId || plan?.chosenScenarioId)) ?? scenarios[0];
  // The scenario's run-rate is value before running costs (AI and licences are cost lines there).
  const runRate = nv ? nv.labourBenefit - nv.oversightCost - nv.errorCost : 0;
  const sendToScenario = () => {
    if (!chosen || !flow || !nv) return;
    strategy.update((p) => ({ ...p, scenarios: p.scenarios.map((s) => (s.id !== chosen.id ? s : { ...s, flows: s.flows.map((f) => (f.flowId === flow.id ? { ...f, runRate: Math.round(runRate) } : f)) })) }));
    setSent(`Set the run-rate for ${flow.name} in ${chosen.name} to ${formatMSEK(runRate)} MSEK a year.`);
  };

  const people = (key: string) => {
    if (key === "as-is") return "People do every step";
    if (key === "to-be") return `${value.stepsDoneByPeople} of ${value.steps.filter((s) => s.status !== "removed").length} steps by people`;
    if (!native) return "";
    const h = native.decisions.filter((d) => d.lane === "human").length;
    return `${native.decisions.length - h} of ${native.decisions.length} decisions by agents or systems; people take exceptions`;
  };

  return (
    <>
      <PageHead dot="find" eyebrow={`Find · ${process.name}`} title="Compare designs"
        sub="Today, the To-be and the AI-native design on the same volume, cost per hour, oversight and AI cost." />

      <div className="ncards">
        {rows.map((r) => (
          <section key={r.key} className={`panel ncard ${r.key === "ai-native" ? "ncard-native" : ""}`}>
            <p className="label">{r.label}</p>
            <b className="num">{formatMSEK(r.net)} <small>MSEK / yr</small></b>
            <span className="muted">{r.key === "as-is" ? "Today's process, the reference" : r.key === "to-be" ? "Today's steps with agents" : "Rebuilt around decisions"}</span>
            {r.net === best && r.key !== "as-is" && <span className="pill-best">Highest net value</span>}
          </section>
        ))}
        {!native && (
          <section className="panel ncard">
            <p className="label">AI-native</p>
            <p className="muted">No AI-native design yet.</p>
            <Link className="btn btn-sm" href={path(`/processes/${process.id}/map?view=ai-native`)}>Start one</Link>
          </section>
        )}
      </div>

      <section className="panel" style={{ overflowX: "auto" }}>
        <table className="tbl ntbl">
          <thead><tr><th></th>{rows.map((r) => <th key={r.key}>{r.label}</th>)}</tr></thead>
          <tbody>
            <tr><td>Net value / yr</td>{rows.map((r) => <td key={r.key} className="num">{formatMSEK(r.net)} MSEK</td>)}</tr>
            <tr><td>Hours released / yr</td>{rows.map((r) => <td key={r.key} className="num">{formatInt(r.hoursReleased)}</td>)}</tr>
            <tr><td>People&apos;s time per {unit}</td>{rows.map((r) => <td key={r.key} className="num">{r.peopleMinutesPerCase.toFixed(1)} min</td>)}</tr>
            <tr><td>{unit[0].toUpperCase() + unit.slice(1)}s with no person involved</td>{rows.map((r) => <td key={r.key} className="num">{pct(r.endToEnd)}</td>)}</tr>
            <tr><td>Cost per {unit}</td>{rows.map((r) => <td key={r.key} className="num">{r.costPerCase.toFixed(0)} SEK</td>)}</tr>
            <tr><td>Who does the work</td>{rows.map((r) => <td key={r.key}>{people(r.key)}</td>)}</tr>
            {native && <>
              <tr><td>Built around</td><td>Steps</td><td>Steps</td><td>{native.outcome || "Outcome not set"}</td></tr>
              <tr><td>Starts with</td><td colSpan={2}>A request</td><td>{native.triggers.map((t) => t.label).join(", ") || "–"}</td></tr>
              <tr><td>Risk control</td><td>People check their own work</td><td>Autonomy level per step</td><td>Confidence threshold, limits and guardrails per decision; {formatMSEK(nv!.errorCost)} MSEK / yr allowed for wrong decisions</td></tr>
              <tr><td>Gone compared with today</td><td>–</td><td>{value.steps.filter((s) => s.status === "removed").map((s) => s.step.name).join(", ") || "–"}</td><td>{native.removed.join(", ") || "–"}</td></tr>
            </>}
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
          &quot;No person involved&quot; multiplies the share each step or decision leaves to people, so it assumes they are independent. Error costs are modelled for the AI-native design only.
          {native?.source === "template" ? " The AI-native figures are the template's example values." : native?.source === "ai" ? " The AI-native figures are Claude's estimates until measured." : ""}
        </p>
      </section>

      {native && nv && (
        <div className="ncompare-actions">
          <section className="panel">
            <p className="label">Value case</p>
            <p>{native.useForValueCase ? "The value case and the next baseline use the AI-native design." : "The value case uses the To-be design today."}</p>
            {editable && (
              <button className={`btn ${native.useForValueCase ? "" : "btn-pri"}`} onClick={() => saveNative(process.id, { ...native, useForValueCase: !native.useForValueCase })}>
                {native.useForValueCase ? "Go back to the To-be" : "Use AI-native in the value case"}
              </button>
            )}
            {" "}<Link className="btn" href={path(`/processes/${process.id}/value`)}>Open value case</Link>
          </section>
          <section className="panel">
            <p className="label">Strategy scenario</p>
            {!flow ? (
              <p className="muted">This process isn&apos;t linked to a flow in the strategy plan. Create it from a flow under Strategy to compare it with a scenario.</p>
            ) : !scenarios.length ? (
              <p className="muted">{flow.name} isn&apos;t in any scenario yet.</p>
            ) : (
              <>
                <p>Run-rate before running costs: <b className="num">{formatMSEK(runRate)} MSEK / yr</b> (labour saved, less oversight and wrong decisions).</p>
                <div className="row-gap">
                  {scenarios.length > 1 && (
                    <select aria-label="Scenario" className="ws-select" value={chosen?.id ?? ""} onChange={(e) => setScenarioId(e.target.value)}>
                      {scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  )}
                  <button className="btn" disabled={!strategy.editable} onClick={sendToScenario}>Send to {scenarios.length > 1 ? "scenario" : chosen?.name}</button>
                </div>
                {sent && <p className="muted" role="status" style={{ fontSize: 13 }}>{sent}</p>}
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
