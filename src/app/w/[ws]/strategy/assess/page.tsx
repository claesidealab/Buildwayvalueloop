"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { call, useWorkspace } from "@/lib/store";
import { useStrategy } from "@/lib/strategy-store";
import { GROUPS, RECOMMENDATIONS, type Recommendation } from "@/domain/assessment";
import { flowPriority } from "@/domain/strategy";
import { PageHead } from "@/components/ui";
import { StrategyTabs } from "@/components/strategy-ui";

type Summary = { respondents: number; recommendation: Recommendation | null; coverage: number; analysed: boolean };

export default function AssessPage() {
  const { slug, path } = useWorkspace();
  const { plan } = useStrategy();
  const [list, setList] = useState<Record<string, Summary> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    call<{ assessments: Record<string, Summary> }>("GET", `/api/workspaces/${slug}/strategy/assessments`).then((r) => setList(r.assessments)).catch((e) => setErr((e as Error).message));
  }, [slug]);
  if (!plan) return <><PageHead eyebrow="Strategy" title="Assess flows" /><StrategyTabs /></>;
  const flows = [...plan.flows].sort((a, b) => flowPriority(b.scores) - flowPriority(a.scores));

  return (
    <>
      <PageHead eyebrow="Strategy" title="Assess flows"
        sub="Find which flows to redesign AI-native, and how. Paste the process documentation, let the people who know the flow answer a short interview, and compare their answers." />
      <StrategyTabs />

      <section className="panel">
        <div className="panel-h"><h2>How the assessment works</h2></div>
        <div className="assess-method">
          <ol>
            <li><b>Documents.</b> Paste process descriptions, SOPs, ticket or case exports and interview notes for the flow.</li>
            <li><b>Interview.</b> The owner, people doing the work and people downstream each answer {GROUPS.length} short sections. Anyone in the workspace can answer.</li>
            <li><b>Scores.</b> Answers are combined (median) into value, waiting, agent fit, evidence, risk and readiness. Where people disagree a lot, it&apos;s flagged: often that is where the real problem is.</li>
            <li><b>Claude reads both</b> and rates each dimension with evidence, lists contradictions and what to ask next, and sketches a first AI-native design to test.</li>
            <li><b>Apply</b> the result to the flow inventory, then map the flow and start its AI-native design from the hypothesis.</li>
          </ol>
          <div className="assess-why">
            <h3>What the studies say matters</h3>
            <ul>
              <li>Redesigning whole workflows, not adding AI to steps, is the practice most linked to profit impact from AI (McKinsey, State of AI).</li>
              <li>Most value comes from a few core flows; fewer, larger bets beat many pilots (BCG).</li>
              <li>Agents do best at gathering and checking information on standard cases with written rules (McKinsey, lessons from agent builds).</li>
              <li>About 70% of the effort is people and process, so ownership and frontline involvement are scored too (BCG 10-20-70).</li>
              <li>Waiting time and handovers, not hands-on time, show where a redesign gains most (process mining practice).</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-h"><h2>Flows</h2><span className="muted" style={{ fontSize: 13 }}>Highest priority first</span></div>
        {err && <p className="banner" role="alert">{err}</p>}
        {flows.length === 0 && <p className="muted">No flows yet. <Link href={path("/strategy/discover")}>Add flows</Link> first.</p>}
        <div className="scroller"><table className="tbl assess-table">
          <thead><tr><th>Flow</th><th>Answered by</th><th>Interview</th><th>Recommendation</th><th>Claude</th><th /></tr></thead>
          <tbody>
            {flows.map((f) => {
              const s = list?.[f.id];
              return (
                <tr key={f.id}>
                  <td><b>{f.name}</b><div className="muted" style={{ fontSize: 12 }}>{f.area}</div></td>
                  <td className="num">{s?.respondents ? `${s.respondents} ${s.respondents === 1 ? "person" : "people"}` : <span className="muted">No one yet</span>}</td>
                  <td className="num">{s ? `${Math.round(s.coverage * 100)}%` : "–"}</td>
                  <td>{s?.recommendation ? <span className={`rec rec-${s.recommendation}`}>{RECOMMENDATIONS[s.recommendation].label}</span> : <span className="muted">–</span>}</td>
                  <td>{s?.analysed ? <span className="ok">Analysed</span> : <span className="muted">–</span>}</td>
                  <td><Link className="btn btn-sm" href={path(`/strategy/assess/${f.id}`)}>{s?.respondents ? "Open" : "Start"}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
