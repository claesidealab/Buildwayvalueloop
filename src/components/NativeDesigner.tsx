"use client";

/**
 * The AI-native tab of Map and redesign: the process rebuilt around an outcome and the
 * decisions needed to reach it, rather than today's steps with more automation.
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { aloneShare, computeNativeValue, newDecision, removeDecision, MAX_CONFIDENCE, MIN_CONFIDENCE, type NativeDecision, type NativeDesign, type NativeLane } from "@/domain/native";
import { formatInt, formatMSEK } from "@/domain/value-model";
import type { ValueCase } from "@/domain/types";
import type { ProcessInstance } from "@/lib/api-types";
import { nativeExampleFor } from "@/templates";
import { NativeCanvas, NATIVE_LANES } from "./NativeCanvas";

const money = (n: number) => `${formatInt(n)} SEK`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const num = (v: string, fallback: number) => { const n = Number(v.replace(",", ".")); return Number.isFinite(n) ? n : fallback; };

/** Text or number field that saves when you leave it (or press Enter). */
function Field({ id, label, value, onSave, type = "text", disabled, suffix, min, max, step, placeholder }: {
  id: string; label: string; value: string | number; onSave: (v: string) => void; type?: "text" | "number" | "textarea";
  disabled?: boolean; suffix?: string; min?: number; max?: number; step?: number; placeholder?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => { if (v.trim() !== String(value)) onSave(v.trim()); };
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      {type === "textarea" ? (
        <textarea id={id} rows={2} value={v} disabled={disabled} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
      ) : (
        <span className="field-row">
          <input id={id} type={type} value={v} disabled={disabled} min={min} max={max} step={step} placeholder={placeholder}
            onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          {suffix && <span className="muted">{suffix}</span>}
        </span>
      )}
    </label>
  );
}

/** Small inline text input for lists (measures, triggers, removed items). */
function Inline({ value, onSave, label, disabled, width }: { value: string; onSave: (v: string) => void; label: string; disabled?: boolean; width?: number }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input className="ninline" aria-label={label} value={v} disabled={disabled} style={width ? { width } : undefined}
      onChange={(e) => setV(e.target.value)} onBlur={() => { if (v.trim() !== value) onSave(v.trim()); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
  );
}

interface Props {
  process: ProcessInstance;
  value: ValueCase;
  editable: boolean;
  tabs: ReactNode;
  comparePath: string;
  onSave: (d: NativeDesign) => void;
  onDelete: () => void;
  onPropose: (notes: string) => Promise<NativeDesign>;
  /** The flow assessment's AI-native hypothesis as notes for Claude, if the flow has been analysed. */
  hypothesis?: { flowName: string; notes: string; href: string } | null;
}

export function NativeDesigner({ process, value, editable, tabs, comparePath, onSave, onDelete, onPropose, hypothesis }: Props) {
  const [proposal, setProposal] = useState<NativeDesign | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [askNotes, setAskNotes] = useState(false);

  const design = proposal ?? process.native;
  const change = (d: NativeDesign) => (proposal ? setProposal(d) : onSave(d));
  const example = nativeExampleFor(process.templateId);
  const hasToday = process.steps.some((s) => s.phase !== "to-be");

  const propose = async () => {
    setBusy(true); setMsg(null);
    try { const d = await onPropose(notes); setProposal({ ...d, useForValueCase: process.native?.useForValueCase ?? false }); setSel(d.decisions[0]?.id ?? null); setAskNotes(false); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  };

  const proposeBox = (
    <div className="nask">
      {hypothesis && (
        <p className="nhyp">
          <a href={hypothesis.href}>The assessment of {hypothesis.flowName}</a> has a first AI-native hypothesis.{" "}
          {notes === hypothesis.notes ? <span className="ok">Added to the notes below.</span>
            : <button type="button" className="linkbtn" onClick={() => setNotes(hypothesis.notes)}>Start from it</button>}
        </p>
      )}
      <label className="field" htmlFor="native-notes">
        <span>Anything Claude should know? (optional)</span>
        <textarea id="native-notes" rows={3} value={notes} maxLength={20000} placeholder="Goals, policies, limits, systems, what customers complain about…" onChange={(e) => setNotes(e.target.value)} />
      </label>
      <p className="muted" style={{ fontSize: 13 }}>Claude reads today&apos;s map (steps, times, shares and agent fit) and these notes. The proposal is shown for review; nothing is saved until you accept it.</p>
    </div>
  );

  if (!design) {
    return (
      <section className="panel nempty">
        <div className="toolbar">{tabs}</div>
        <h2>Redesign around decisions</h2>
        <p>To-be improves today&apos;s steps. An AI-native design starts from the outcome the customer wants and asks which decisions are needed to get there: who makes each one, when an agent may act alone, and where it hands over to a person.</p>
        {!hasToday ? <p className="muted">Map today&apos;s process in the As-is view first, so the design can be compared with it like for like.</p> : editable ? (
          <>
            {proposeBox}
            <div className="row-gap">
              <button className="btn btn-pri" disabled={busy} onClick={propose}>{busy ? "Claude is working… (up to a minute)" : "Propose with Claude"}</button>
              {example && <button className="btn" disabled={busy} onClick={() => onSave(example)}>Start from the template&apos;s example</button>}
              <button className="btn" disabled={busy} onClick={() => onSave({ outcome: "", measures: [], triggers: [{ id: "t-start", label: "Case arrives", next: [] }], decisions: [], removed: [], source: "manual", useForValueCase: false })}>Start empty</button>
            </div>
            {msg && <p className="nmsg" role="status">{msg}{example ? " You can start from the template's example instead." : ""}</p>}
          </>
        ) : <p className="muted">No AI-native design yet.</p>}
      </section>
    );
  }

  const nv = computeNativeValue(design, process.assumptions, value.asIsHours);
  const dv = nv.decisions.find((x) => x.decision.id === sel) ?? null;
  const d = dv?.decision ?? null;
  const patch = (id: string, p: Partial<NativeDecision>) => change({ ...design, decisions: design.decisions.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const setLane = (x: NativeDecision, lane: NativeLane) => patch(x.id, { lane, level: lane === "agent" ? (x.level >= 3 ? x.level : 3) : lane === "system" ? 4 : 0 });
  const delta = nv.net - value.net;
  const others = design.decisions.filter((x) => x.id !== d?.id);

  const addDecision = () => {
    const n = newDecision(design);
    const after = d ? { ...n, x: d.x + 220 } : n;
    change({ ...design, decisions: [...design.decisions.map((x) => (d && x.id === d.id ? { ...x, next: [...x.next, n.id] } : x)), after] });
    setSel(n.id);
  };

  return (
    <>
      {proposal ? (
        <div className="gap nbanner" role="status">
          <p><b>First proposal from Claude, ready to review.</b> {proposal.decisions.length} decisions built around the outcome. Shares, times and error figures are Claude&apos;s estimates: check them in the workshop. Nothing is saved until you accept.</p>
          <button className="btn btn-pri" onClick={() => { onSave(proposal); setProposal(null); }}>Accept all decisions</button>
          <button className="btn" onClick={() => setProposal(null)}>{process.native ? "Keep current design" : "Discard"}</button>
        </div>
      ) : design.source === "template" ? (
        <p className="nnote">Example design from the {process.name} template. The figures are example values to adjust, not benchmarks.</p>
      ) : design.source === "ai" ? (
        <p className="nnote">Proposed by Claude and accepted. Shares, times and error figures are estimates until measured.</p>
      ) : null}

      <div className="ntop">
        <section className="panel noutcome">
          <p className="label">Outcome</p>
          <Field id="native-outcome" label="What the customer gets" type="textarea" value={design.outcome} disabled={!editable} placeholder="The customer's issue is resolved and they know it…"
            onSave={(v) => change({ ...design, outcome: v })} />
          <p className="label" style={{ marginTop: 6 }}>Measures</p>
          <ul className="nlist">
            {design.measures.map((m, i) => (
              <li key={i}>
                <Inline label="Measure" value={m.label} disabled={!editable} onSave={(v) => change({ ...design, measures: design.measures.map((x, j) => (j === i ? { ...x, label: v } : x)) })} />
                <Inline label="Target" value={m.target} disabled={!editable} width={160} onSave={(v) => change({ ...design, measures: design.measures.map((x, j) => (j === i ? { ...x, target: v } : x)) })} />
                {editable && <button className="linkbtn" aria-label={`Remove ${m.label}`} onClick={() => change({ ...design, measures: design.measures.filter((_, j) => j !== i) })}>×</button>}
              </li>
            ))}
          </ul>
          {editable && design.measures.length < 8 && <button className="linkbtn" onClick={() => change({ ...design, measures: [...design.measures, { label: "New measure", target: "Target" }] })}>+ Add measure</button>}
        </section>
        <section className="panel">
          <p className="label">Triggers</p>
          <ul className="nlist">
            {design.triggers.map((t, i) => (
              <li key={t.id}>
                <Inline label="Trigger" value={t.label} disabled={!editable} onSave={(v) => v && change({ ...design, triggers: design.triggers.map((x, j) => (j === i ? { ...x, label: v } : x)) })} />
                {editable && <button className="linkbtn" aria-label={`Remove ${t.label}`} onClick={() => change({ ...design, triggers: design.triggers.filter((_, j) => j !== i) })}>×</button>}
              </li>
            ))}
          </ul>
          {editable && design.triggers.length < 8 && (
            <button className="linkbtn" onClick={() => {
              const ids = new Set([...design.triggers.map((t) => t.id), ...design.decisions.map((x) => x.id)]);
              let n = design.triggers.length + 1; while (ids.has(`t${n}`)) n++;
              const first = [...design.decisions].sort((a, b) => a.x - b.x)[0];
              change({ ...design, triggers: [...design.triggers, { id: `t${n}`, label: "New trigger", next: first ? [first.id] : [] }] });
            }}>+ Add trigger</button>
          )}
          <p className="label" style={{ marginTop: 14 }}>Gone compared with today</p>
          <div className="chips">
            {design.removed.map((r, i) => (
              <span key={i} className="chip-removed"><s>{r}</s>{editable && <button className="linkbtn" aria-label={`Put back ${r}`} onClick={() => change({ ...design, removed: design.removed.filter((_, j) => j !== i) })}>×</button>}</span>
            ))}
            {editable && design.removed.length < 20 && <AddChip onAdd={(v) => change({ ...design, removed: [...design.removed, v] })} />}
          </div>
        </section>
      </div>

      <div className="map-grid">
        <section className="panel">
          <div className="toolbar">
            {tabs}
            {editable && !proposal && <button className="btn btn-sm" onClick={addDecision} title={d ? `Adds a decision after ${d.question}` : undefined}>+ Add decision</button>}
            {editable && <button className="btn btn-sm" disabled={busy} onClick={() => (askNotes ? propose() : setAskNotes(true))}>{busy ? "Claude is working…" : askNotes ? "Send to Claude" : "Propose again with Claude"}</button>}
            <Link className="btn btn-sm" href={comparePath}>Compare designs</Link>
            <div className="key"><span><i className="dot d-run" />Person</span><span><i className="dot d-build" />AI agent</span><span><i className="dot d-find" />System</span><span title="Below the confidence threshold, outside the limit or unclear"><i className="nkey-handover" />Hand-over: unsure or outside policy</span></div>
          </div>
          {askNotes && !busy && <>{proposeBox}<button className="linkbtn" onClick={() => setAskNotes(false)}>Cancel</button></>}
          {msg && <p className="nmsg" role="status">{msg}</p>}
          <p className="muted canvas-hint">Drag a decision into another lane to change who makes it. Drag from its right edge to another decision to add an arrow. Hand-overs are set in the inspector.</p>
          <NativeCanvas design={design} editable={editable} selected={d?.id ?? null} onSelect={setSel} onChange={change} money={money} />
          <div className="summary">
            <div><small>Net value / yr</small><b className="num">{formatMSEK(nv.net)} MSEK</b></div>
            <div><small>vs To-be</small><b className="num">{delta >= 0 ? "+" : ""}{formatMSEK(delta)}</b></div>
            <div><small>Without a person</small><b className="num">{pct(nv.endToEnd)}</b></div>
            <div><small>People min / {process.unit}</small><b className="num">{nv.peopleMinutesPerCase.toFixed(1)}</b></div>
            <div><small>Cost / {process.unit}</small><b className="num">{nv.costPerCase.toFixed(0)} SEK</b></div>
            <div className="go"><Link className="btn" href={comparePath}>Compare with today and To-be</Link></div>
          </div>
          {!proposal && editable && (
            <div className="nfoot">
              <label className="check">
                <input type="checkbox" checked={design.useForValueCase} onChange={(e) => change({ ...design, useForValueCase: e.target.checked })} />
                Use the AI-native design in the value case and the next baseline
              </label>
              {confirmDiscard ? (
                <span className="confirm">Discard the AI-native design? <button className="btn btn-sm btn-pri" onClick={() => { onDelete(); setConfirmDiscard(false); setSel(null); }}>Discard</button> <button className="btn btn-sm" onClick={() => setConfirmDiscard(false)}>Keep</button></span>
              ) : <button className="linkbtn" onClick={() => setConfirmDiscard(true)}>Discard design</button>}
            </div>
          )}
        </section>

        <aside className="panel insp insp-wide">
          {!d || !dv ? (
            <>
              <p className="label">Inspector</p>
              <p className="muted">Select a decision on the map to see who makes it, when an agent acts alone, and what it is worth.</p>
              <dl className="kv">
                <dt>Decisions</dt><dd className="num">{design.decisions.length}</dd>
                <dt>Made by agents</dt><dd className="num">{design.decisions.filter((x) => x.lane === "agent").length}</dd>
                <dt>People hours / yr</dt><dd className="num">{formatInt(nv.peopleHours)}</dd>
                <dt>Hours released / yr</dt><dd className="num">{formatInt(nv.hoursReleased)}</dd>
                <dt>Cost of wrong decisions / yr</dt><dd className="num">{formatMSEK(nv.errorCost)} MSEK</dd>
              </dl>
            </>
          ) : (
            <>
              <p className="label">Decision</p>
              <Field id="nd-q" label="Question" value={d.question} disabled={!editable} onSave={(v) => v && patch(d.id, { question: v })} />
              <div>
                <p className="label" style={{ marginBottom: 8 }}>Made by</p>
                <div className="seg" role="group" aria-label="Made by">
                  {NATIVE_LANES.map((l) => <button key={l.lane} disabled={!editable} aria-pressed={d.lane === l.lane} onClick={() => setLane(d, l.lane)}>{l.label}</button>)}
                </div>
                {d.lane === "agent" && (
                  <div className="seg" role="group" aria-label="Autonomy" style={{ marginLeft: 8 }}>
                    <button disabled={!editable} aria-pressed={d.level === 3} title="Acts and escalates" onClick={() => patch(d.id, { level: 3 })}>L3</button>
                    <button disabled={!editable} aria-pressed={d.level === 4} title="Acts alone" onClick={() => patch(d.id, { level: 4 })}>L4</button>
                  </div>
                )}
              </div>
              {d.lane === "agent" && (
                <label className="field" htmlFor="nd-conf">
                  <span>Acts alone at confidence ≥ <b className="num">{d.confidence}%</b></span>
                  <input id="nd-conf" type="range" min={MIN_CONFIDENCE} max={MAX_CONFIDENCE} step={1} value={d.confidence} disabled={!editable}
                    onChange={(e) => patch(d.id, { confidence: Number(e.target.value) })} />
                  <span className="muted" style={{ fontSize: 13 }}>Stricter hands more to people and lets fewer mistakes through.</span>
                </label>
              )}
              <Field id="nd-in" label="Inputs" type="textarea" value={d.inputs} disabled={!editable} onSave={(v) => patch(d.id, { inputs: v })} />
              <Field id="nd-alone" label={d.lane === "human" ? "When a person decides" : "Acts alone when"} type="textarea" value={d.actsAloneWhen} disabled={!editable} onSave={(v) => patch(d.id, { actsAloneWhen: v })} />
              {d.lane !== "human" && (
                <label className="field" htmlFor="nd-hand">
                  <span>Hands over to</span>
                  <select id="nd-hand" value={d.handoverTo ?? ""} disabled={!editable} onChange={(e) => patch(d.id, { handoverTo: e.target.value || null })}>
                    <option value="">Nobody (people pick up the rest here)</option>
                    {others.map((o) => <option key={o.id} value={o.id}>{o.question}{o.lane === "human" ? " (person)" : ""}</option>)}
                  </select>
                </label>
              )}
              <Field id="nd-guard" label="Guardrails" type="textarea" value={d.guardrails} disabled={!editable} onSave={(v) => patch(d.id, { guardrails: v })} />
              <Field id="nd-out" label="Output" type="textarea" value={d.output} disabled={!editable} onSave={(v) => patch(d.id, { output: v })} />
              {d.lane === "agent" && (
                <Field id="nd-limit" label="Limit the agent may commit alone" type="number" min={0} suffix="SEK, empty for none" value={d.limit ?? ""} disabled={!editable}
                  onSave={(v) => patch(d.id, { limit: v === "" ? null : Math.max(0, num(v, d.limit ?? 0)) })} />
              )}

              <details className="fit-edit" open>
                <summary>Figures for the value case</summary>
                <div className="field-pair">
                  <Field id="nd-share" label={dv.fromHandover ? "Share of cases (from hand-overs)" : "Share of cases"} type="number" min={0} max={100} suffix="%" value={d.caseShare} disabled={!editable || dv.fromHandover}
                    onSave={(v) => patch(d.id, { caseShare: Math.min(100, Math.max(0, num(v, d.caseShare))) })} />
                  <Field id="nd-min" label="Time when a person decides" type="number" min={0} max={1440} step={0.1} suffix={`min / ${process.unit}`} value={d.minutesIfManual} disabled={!editable}
                    onSave={(v) => patch(d.id, { minutesIfManual: Math.max(0, num(v, d.minutesIfManual)) })} />
                </div>
                {d.lane === "agent" && (
                  <div className="field-pair">
                    <Field id="nd-ref" label="Handled alone at 85%" type="number" min={0} max={100} suffix="%" value={d.aloneAtReference} disabled={!editable}
                      onSave={(v) => patch(d.id, { aloneAtReference: Math.min(100, Math.max(0, num(v, d.aloneAtReference))) })} />
                    <Field id="nd-err" label="Extra wrong at 85%" type="number" min={0} max={50} step={0.1} suffix="%" value={d.errorRateAtReference} disabled={!editable}
                      onSave={(v) => patch(d.id, { errorRateAtReference: Math.min(50, Math.max(0, num(v, d.errorRateAtReference))) })} />
                  </div>
                )}
                {d.lane !== "human" && (
                  <Field id="nd-ecost" label="Cost of a wrong decision" type="number" min={0} suffix="SEK" value={d.errorCost} disabled={!editable}
                    onSave={(v) => patch(d.id, { errorCost: Math.max(0, num(v, d.errorCost)) })} />
                )}
              </details>

              <dl className="kv">
                <dt>Decisions / month</dt><dd className="num">{formatInt(dv.volume / 12)}</dd>
                {d.lane === "agent" && <><dt>Taken alone</dt><dd className="num">{pct(aloneShare(d))}</dd><dt>Handed over</dt><dd className="num">{pct(1 - aloneShare(d))}</dd></>}
                {d.lane !== "human" && <><dt>Wrong / month</dt><dd className="num">~{formatInt(dv.wrong / 12)}</dd></>}
                <dt>Value / yr vs a person</dt><dd className="num">{formatMSEK(dv.contribution)} MSEK</dd>
              </dl>

              {editable && (
                <button className="btn btn-sm" onClick={() => { change(removeDecision(design, d.id)); setSel(null); }}>Remove decision</button>
              )}
            </>
          )}
        </aside>
      </div>
    </>
  );
}

function AddChip({ onAdd }: { onAdd: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <input className="ninline" aria-label="Add something that's gone" placeholder="+ Add" value={v} style={{ width: 140 }}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && v.trim()) { onAdd(v.trim().slice(0, 80)); setV(""); } }}
      onBlur={() => { if (v.trim()) { onAdd(v.trim().slice(0, 80)); setV(""); } }} />
  );
}
