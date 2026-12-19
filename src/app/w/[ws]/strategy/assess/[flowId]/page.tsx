"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { call, runAiJob, useWorkspace } from "@/lib/store";
import { useStrategy } from "@/lib/strategy-store";
import {
  DIMENSIONS, GROUPS, QUESTIONS, RECOMMENDATIONS, toRating,
  type Answers, type AssessmentResult, type FlowAnalysis, type Question, type Respondent,
} from "@/domain/assessment";
import type { StrategyFlow } from "@/domain/strategy";
import { PageHead } from "@/components/ui";
import { StrategyTabs } from "@/components/strategy-ui";

interface View {
  flow: StrategyFlow;
  material: string;
  analysis: FlowAnalysis | null;
  analysedAt: string | null;
  respondents: Array<Respondent & { userId: string; updatedAt: string }>;
  mine: { role: string; answers: Answers } | null;
  result: AssessmentResult;
}

const LANE = { agent: "AI agent", human: "Person", system: "System" } as const;
const LANE_CLASS = { agent: "s-agent", human: "s-human", system: "s-system" } as const;
const RATING = { low: "Low", medium: "Medium", high: "High" } as const;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

function QuestionField({ q, value, onChange, disabled }: { q: Question; value: number | string | undefined; onChange: (v: number | string | undefined) => void; disabled: boolean }) {
  const id = `q-${q.id}`;
  if (q.kind === "choice") {
    return (
      <fieldset className="aq" disabled={disabled}>
        <legend>{q.text}</legend>
        {q.help && <p className="muted aq-help">{q.help}</p>}
        <div className="aq-options">
          {q.options!.map((o, i) => (
            <label key={i} className={`aq-option${value === i ? " on" : ""}`}>
              <input type="radio" name={id} checked={value === i} onChange={() => onChange(i)} />
              {o.label}
            </label>
          ))}
          {value !== undefined && <button type="button" className="linkbtn" onClick={() => onChange(undefined)}>Clear</button>}
        </div>
      </fieldset>
    );
  }
  return (
    <div className="aq">
      <label htmlFor={id} className="aq-label">{q.text}</label>
      {q.help && <p className="muted aq-help">{q.help}</p>}
      {q.kind === "number" ? (
        <span className="field-row">
          <input id={id} type="number" min={q.min} max={q.max} disabled={disabled} value={typeof value === "number" ? value : ""}
            onChange={(e) => onChange(e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)))} style={{ width: 140 }} />
          <span className="muted">{q.unit}</span>
        </span>
      ) : (
        <textarea id={id} rows={2} maxLength={1000} disabled={disabled} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || undefined)} />
      )}
    </div>
  );
}

function ScoreBars({ result }: { result: AssessmentResult }) {
  return (
    <div className="ascores">
      {DIMENSIONS.map((d) => {
        const v = result.scores[d.id];
        return (
          <div key={d.id} className="ascore" title={d.help}>
            <span className="ascore-l">{d.label}{d.id === "risk" && <span className="muted"> (higher is riskier)</span>}</span>
            <span className={`ascore-bar${d.id === "risk" ? " risk" : ""}`}><i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} /></span>
            <span className="ascore-v num">{v === null ? <span className="muted">–</span> : `${RATING[toRating(v)]} · ${Math.round(v * 100)}`}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function FlowAssessmentPage({ params }: { params: Promise<{ flowId: string }> }) {
  const { flowId } = use(params);
  const router = useRouter();
  const { slug, path, can } = useWorkspace();
  const { plan, editable, applyAssessment, createProcess } = useStrategy();
  const base = `/api/workspaces/${slug}/strategy/flows/${flowId}/assessment`;
  const [view, setView] = useState<View | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [role, setRole] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [material, setMaterial] = useState("");
  const [materialMsg, setMaterialMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<"answers" | "material" | "analyse" | "apply" | null>(null);
  const [aiMsg, setAiMsg] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  const show = useCallback((v: View, resetDraft: boolean) => {
    setView(v);
    if (resetDraft) { setAnswers(v.mine?.answers ?? {}); setRole(v.mine?.role ?? ""); setMaterial(v.material); setDirty(false); }
  }, []);
  useEffect(() => {
    call<View>("GET", base).then((v) => show(v, true)).catch((e) => setLoadErr((e as Error).message));
  }, [base, show]);

  if (loadErr) return <><PageHead eyebrow="Strategy · Assess flows" title="Assessment" /><StrategyTabs /><p className="banner" role="alert">{loadErr}</p></>;
  if (!view || !plan) return <><PageHead eyebrow="Strategy · Assess flows" title="Assessment" /><StrategyTabs /></>;

  const canAnswer = can("assessment.answer");
  const { result, analysis } = view;
  const flow = plan.flows.find((f) => f.id === flowId) ?? view.flow;
  const answeredCount = QUESTIONS.filter((q) => answers[q.id] !== undefined).length;
  const setAnswer = (id: string, v: number | string | undefined) => {
    setAnswers((a) => { const n = { ...a }; if (v === undefined) delete n[id]; else n[id] = v; return n; });
    setDirty(true); setSaveMsg(null);
  };

  const saveAnswers = async () => {
    setBusy("answers"); setSaveMsg(null);
    try { show(await call<View>("PUT", base, { role, answers }), true); setSaveMsg("Saved. The result below includes your answers."); }
    catch (e) { setSaveMsg(`Could not save: ${(e as Error).message}`); }
    finally { setBusy(null); }
  };
  const saveMaterial = async () => {
    setBusy("material"); setMaterialMsg(null);
    try { const v = await call<View>("PUT", `${base}/material`, { material }); setView(v); setMaterialMsg("Saved."); }
    catch (e) { setMaterialMsg(`Could not save: ${(e as Error).message}`); }
    finally { setBusy(null); }
  };
  const analyse = async () => {
    setBusy("analyse"); setAiMsg(null);
    try {
      if (material !== view.material) await call<View>("PUT", `${base}/material`, { material });
      await runAiJob<{ analysis: FlowAnalysis }>(slug, `${base}/analyse`, {});
      show(await call<View>("GET", base), false);
    } catch (e) { setAiMsg((e as Error).message); }
    finally { setBusy(null); }
  };
  const apply = async () => {
    setBusy("apply");
    const ok = await applyAssessment(flowId);
    setApplied(ok); setBusy(null);
  };
  const toProcess = async () => {
    const pid = await createProcess(flowId);
    if (pid) router.push(path(`/processes/${pid}/map?view=ai-native`));
  };

  const rec = result.recommendation ? RECOMMENDATIONS[result.recommendation] : null;
  const wouldChange = result.flowScores && rec && (rec.decision !== flow.decision || (Object.keys(result.flowScores) as Array<keyof typeof result.flowScores>).some((k) => result.flowScores![k] !== flow.scores[k]));

  return (
    <>
      <PageHead eyebrow="Strategy · Assess flows" title={flow.name}
        sub={flow.description || "Paste the process documentation, answer the interview and compare everyone's answers to decide whether and how to redesign this flow."} />
      <StrategyTabs />
      <p><Link href={path("/strategy/assess")}>← All flows</Link></p>

      <div className="assess-grid">
        <div className="assess-col">
          <section className="panel">
            <div className="panel-h"><h2>Your interview</h2><span className="muted num" style={{ fontSize: 13 }}>{answeredCount} of {QUESTIONS.length} answered</span></div>
            <p className="muted" style={{ fontSize: 14 }}>Answer what you know; skip the rest. Everyone answers separately, so differences show up. Estimates are fine.</p>
            <label className="field" htmlFor="a-role" style={{ marginTop: 12 }}>
              <span>Your role in the flow</span>
              <input id="a-role" type="text" maxLength={80} value={role} disabled={!canAnswer} placeholder="For example: process owner, handles cases, receives the result"
                onChange={(e) => { setRole(e.target.value); setDirty(true); }} />
            </label>
            {GROUPS.map((g) => (
              <div key={g.group} className="agroup">
                <h3>{g.title}</h3>
                <p className="muted agroup-why">{g.why}</p>
                {QUESTIONS.filter((q) => q.group === g.group).map((q) => (
                  <QuestionField key={q.id} q={q} value={answers[q.id]} disabled={!canAnswer} onChange={(v) => setAnswer(q.id, v)} />
                ))}
              </div>
            ))}
            {canAnswer && (
              <div className="asave">
                <button className="btn btn-pri" disabled={busy === "answers" || !dirty} onClick={saveAnswers}>{busy === "answers" ? "Saving…" : view.mine ? "Save my answers" : "Submit my answers"}</button>
                {saveMsg && <span className={saveMsg.startsWith("Saved") ? "ok" : "banner"} role="status">{saveMsg}</span>}
                {dirty && !saveMsg && <span className="muted" style={{ fontSize: 13 }}>Unsaved changes</span>}
              </div>
            )}
          </section>
        </div>

        <div className="assess-col">
          <section className="panel">
            <div className="panel-h"><h2>Result</h2><span className="muted" style={{ fontSize: 13 }}>{result.respondents} {result.respondents === 1 ? "person" : "people"} · interview {Math.round(result.coverage * 100)}% covered</span></div>
            {rec ? (
              <div className={`arec rec-${result.recommendation}`}>
                <span className="label">Recommendation</span>
                <b>{rec.label}</b>
                {result.reasons.map((r, i) => <p key={i}>{r}</p>)}
              </div>
            ) : <p className="muted">{result.reasons[0] ?? "No answers yet."}</p>}
            {result.cautions.length > 0 && <ul className="acautions">{result.cautions.map((c, i) => <li key={i}>{c}</li>)}</ul>}
            <ScoreBars result={result} />
            <div className="afacts">
              <div><span className="label">Hours a year</span><b className="num">{result.hoursPerYear === null ? "–" : fmt(result.hoursPerYear)}</b></div>
              <div><span className="label">Cases a year</span><b className="num">{result.casesPerYear === null ? "–" : fmt(result.casesPerYear)}</b></div>
              <div><span className="label">Hands-on share of lead time</span><b className="num">{result.flowEfficiency === null ? "–" : `${(result.flowEfficiency * 100).toFixed(result.flowEfficiency < 0.1 ? 1 : 0)}%`}</b></div>
            </div>
            <p className="muted" style={{ fontSize: 12 }}>Computed from the answers (median of everyone). Hours and cases are the respondents&apos; estimates until measured.</p>
            {editable && result.flowScores && rec && (
              <div className="aapply">
                <p style={{ fontSize: 14 }}>Apply to the flow inventory: value <b>{RATING[result.flowScores.value]}</b>, evidence <b>{RATING[result.flowScores.evidence]}</b>, waiting <b>{RATING[result.flowScores.waiting]}</b>, volume <b>{RATING[result.flowScores.volume]}</b>, decision <b>{rec.label}</b>.</p>
                {applied && !wouldChange ? <span className="ok" role="status">Applied to the flow inventory</span>
                  : <button className="btn btn-sm" disabled={busy === "apply" || !wouldChange} onClick={apply}>{wouldChange ? "Apply to the flow" : "The flow already matches"}</button>}
              </div>
            )}
            {result.recommendation === "ai-native" && (
              <div className="row-gap" style={{ marginTop: 12 }}>
                {flow.processId ? <Link className="btn btn-sm btn-pri" href={path(`/processes/${flow.processId}/map?view=ai-native`)}>Open the AI-native design</Link>
                  : editable && can("design.edit") ? <button className="btn btn-sm btn-pri" onClick={toProcess}>Map this flow and design it AI-native</button> : null}
              </div>
            )}
          </section>

          {result.divergent.length > 0 && (
            <section className="panel">
              <div className="panel-h"><h2>Where people disagree</h2></div>
              <p className="muted" style={{ fontSize: 14 }}>Large differences often show where the real problem is. Talk them through before deciding.</p>
              {result.divergent.map((d) => (
                <div key={d.id} className="adiv">
                  <p><b>{d.text}</b></p>
                  <ul>{d.answers.map((a, i) => <li key={i}>{a.name}: {a.answer}</li>)}</ul>
                </div>
              ))}
            </section>
          )}

          <section className="panel">
            <div className="panel-h"><h2>Who answered</h2></div>
            {view.respondents.length === 0 ? <p className="muted">No one yet. Ask the owner, two or three people who do the work and someone who receives the result to answer here.</p> : (
              <ul className="arespondents">
                {view.respondents.map((r) => <li key={r.userId}><b>{r.name}</b>{r.role && <span className="muted"> · {r.role}</span>}<span className="muted num"> · {Object.keys(r.answers).length} answers</span></li>)}
              </ul>
            )}
          </section>

          <section className="panel ai-panel">
            <div className="panel-h"><h2>Process documentation</h2><span className="pill">Claude</span></div>
            <p className="muted" style={{ fontSize: 14 }}>Paste process descriptions, instructions, a sample of cases or tickets, or interview notes. Claude reads them with the answers.</p>
            <label className="field" htmlFor="a-material" style={{ marginTop: 10 }}>
              <span>Material</span>
              <textarea id="a-material" rows={8} maxLength={100_000} value={material} disabled={!editable} onChange={(e) => { setMaterial(e.target.value); setMaterialMsg(null); }}
                placeholder="For example: Requests arrive by email and phone. First line logs them in the ticket system and assigns a category…" />
            </label>
            {editable && (
              <div className="row-gap" style={{ marginTop: 10 }}>
                <button className="btn btn-sm" disabled={busy !== null || material === view.material} onClick={saveMaterial}>{busy === "material" ? "Saving…" : "Save material"}</button>
                <button className="btn btn-sm btn-pri" disabled={busy !== null} onClick={analyse}>{busy === "analyse" ? "Claude is reading… (up to a minute)" : analysis ? "Analyse again" : "Analyse with Claude"}</button>
                {materialMsg && <span className={materialMsg === "Saved." ? "ok" : "banner"} role="status">{materialMsg}</span>}
              </div>
            )}
            {editable && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>The material and the answers are sent to Anthropic&apos;s Claude to analyse. Leave out personal data.</p>}
            {aiMsg && <p className="banner" role="alert" style={{ marginTop: 10 }}>{aiMsg}</p>}
          </section>

          {analysis && (
            <section className="panel">
              <div className="panel-h"><h2>Claude&apos;s analysis</h2><span className="muted" style={{ fontSize: 12 }}>{view.analysedAt ? new Date(view.analysedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : ""}</span></div>
              <p className="nnote">Advisory. Check it against what you know; the scores above come from the answers only.</p>
              <p>{analysis.summary}</p>
              {analysis.ratings.length > 0 && (
                <div className="aratings">
                  {analysis.ratings.map((r) => (
                    <div key={r.dimension}><span className="label">{DIMENSIONS.find((d) => d.id === r.dimension)?.label}</span><b>{RATING[r.rating]}</b><span className="muted">“{r.evidence}”</span></div>
                  ))}
                </div>
              )}
              {analysis.contradictions.length > 0 && <><h3 className="ah3">Contradictions</h3><ul>{analysis.contradictions.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
              {analysis.gaps.length > 0 && <><h3 className="ah3">Ask next</h3><ul>{analysis.gaps.map((g, i) => <li key={i}><b>{g.question}</b> <span className="muted">{g.why}</span></li>)}</ul></>}
              <h3 className="ah3">First AI-native hypothesis</h3>
              {analysis.hypothesis.outcome && <p><span className="label">Outcome</span> {analysis.hypothesis.outcome}</p>}
              <div className="ahyp">
                {analysis.hypothesis.decisions.map((d, i) => (
                  <div key={i} className="ahyp-d"><span className={`lane-tag ${LANE_CLASS[d.lane]}`}>{LANE[d.lane]}</span><b>{d.question}</b><span className="muted">{d.why}</span></div>
                ))}
              </div>
              {analysis.hypothesis.removed.length > 0 && <p style={{ marginTop: 8 }}><span className="label">Gone compared with today</span> {analysis.hypothesis.removed.join(" · ")}</p>}
              {flow.processId && <p style={{ marginTop: 10 }}><Link className="btn btn-sm" href={path(`/processes/${flow.processId}/map?view=ai-native`)}>Use it in the AI-native design</Link></p>}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
