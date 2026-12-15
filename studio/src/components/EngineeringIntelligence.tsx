import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { RunSummary } from '../types';
import { Button, InlineError, PageTitle, Panel } from './ui';

type Props = { systemId: string; digest: string; interfaceId: string; runs: RunSummary[]; initialTab?: Tab; initialRunId?: string; publicDemo?: boolean };
type TraceRequirement = {
  requirement_id: string; contract_path: string; digest: string; generated_artifacts: string[];
  scenario_ids: string[]; native_run_ids: string[]; independent_verdicts: Record<string, string>;
  counterexample_run_ids: string[]; recommendation_run_ids: string[]; evidence_status: string; status: string;
};
const tabs = ['Impact', 'Recommendation', 'Regression', 'Traceability', 'Exploration'] as const;
type Tab = typeof tabs[number];

export function EngineeringIntelligence({ systemId, digest, interfaceId, runs, initialTab = 'Impact', initialRunId = '', publicDemo = false, onOpenContract, onOpenArtifact, onOpenScenario, onOpenRun, onOpenRecommendation }: Props & {
  onOpenContract: (digest: string) => void; onOpenArtifact: (name: string) => void;
  onOpenScenario: (scenario: string, runId?: string) => void; onOpenRun: (id: string, destination?: 'verification' | 'counterexample' | 'timeline') => void;
  onOpenRecommendation: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [from, setFrom] = useState('');
  const [base, setBase] = useState('');
  const [current, setCurrent] = useState('');
  const [run, setRun] = useState(initialRunId);
  const [objective, setObjective] = useState('response_latency');
  const [budget, setBudget] = useState('10,20');
  const [result, setResult] = useState<unknown>();
  const handleOpenRecommendation = (id: string) => { setRun(id); setTab('Recommendation'); setResult(undefined); onOpenRecommendation(id); };
  const versions = useQuery({ queryKey: ['versions', systemId], queryFn: () => api.versions(systemId), enabled: Boolean(systemId) });
  const action = useMutation({ mutationFn: async () => {
    if (tab === 'Impact') return api.impact(systemId, from || versions.data?.versions.find(v => v.system_sha256 !== digest)?.system_sha256 || digest, digest);
    if (tab === 'Recommendation') return api.recommendation(run, objective);
    if (tab === 'Regression') return api.regression(base, current);
    if (tab === 'Traceability') return api.traceability(systemId, digest);
    const values = budget.split(',').map(v => Number(v.trim())).filter(Number.isFinite);
    return api.explore(systemId, interfaceId, { response_deadline_ms: values });
  }, onSuccess: setResult });
  const readyRuns = runs.filter(r => !['PENDING', 'RUNNING'].includes(r.status));
  const executeLabel: Record<Tab, string> = { Impact: 'Analyze version impact', Recommendation: 'Evaluate evidence', Regression: 'Compare runs', Traceability: 'Build traceability matrix', Exploration: 'Generate bounded candidates' };
  return <div className="workspace-page">
    <PageTitle eyebrow="DETERMINISTIC ENGINEERING INTELLIGENCE" title="Engineering intelligence" description={publicDemo ? 'Browse archived engineering analysis outputs from the sanitized release.' : 'Contract impact and evidence analysis are computed from supported contract fields and stored QNX verification artifacts.'} />
    {publicDemo && <div className="connection-banner" role="status">Recorded Phase 04 intelligence outputs. Results retain their original contract digests and run IDs and are not recalculated against the current Phase 05 contract.</div>}
    <div className="workspace-tabs" role="tablist">{tabs.map(name => <button role="tab" aria-selected={tab === name} className={tab === name ? 'active' : ''} key={name} onClick={() => { setTab(name); setResult(undefined); }}>{name}</button>)}</div>
    <Panel title={tab} subtitle={publicDemo ? 'Static historical evidence. This panel does not recalculate analysis.' : 'Inputs are bounded and the independent verifier remains authoritative.'}>
      {publicDemo && tab === 'Impact' && <p className="muted-note">A standalone sanitized contract-impact response is not present in the public release fixtures. The historical regression comparison is available in the Regression tab.</p>}
      {!publicDemo && tab === 'Impact' && <label>Compare from version<select value={from} onChange={e => setFrom(e.target.value)}><option value="">Most recent prior version</option>{versions.data?.versions.map(v => <option key={v.system_sha256} value={v.system_sha256}>{v.system_sha256.slice(0, 16)}{v.system_sha256 === digest ? ' · current' : ''}</option>)}</select></label>}
      {!publicDemo && tab === 'Recommendation' && <><label>Native run<select value={run} onChange={e => setRun(e.target.value)}><option value="">Select completed run</option>{readyRuns.map(r => <option value={r.run_id} key={r.run_id}>{r.run_id.slice(0, 12)} · {r.status} · {r.system_digest.slice(0, 8)}</option>)}</select></label><label>Optimization objective<select value={objective} onChange={e => setObjective(e.target.value)}><option value="response_latency">Observed response latency</option><option value="blocking_duration">Observed blocking duration</option></select></label><p>Recommendation needs at least three normal and three fault samples per candidate. Current P02 single-sample runs return insufficient evidence.</p></>}
      {!publicDemo && tab === 'Regression' && <><label>Baseline<select value={base} onChange={e => setBase(e.target.value)}><option value="">Select baseline</option>{readyRuns.map(r => <option value={r.run_id} key={r.run_id}>{r.run_id.slice(0, 12)} · {r.system_digest.slice(0, 8)}</option>)}</select></label><label>Current run<select value={current} onChange={e => setCurrent(e.target.value)}><option value="">Select current</option>{readyRuns.map(r => <option value={r.run_id} key={r.run_id}>{r.run_id.slice(0, 12)} · {r.system_digest.slice(0, 8)}</option>)}</select></label></>}
      {!publicDemo && tab === 'Exploration' && <label>Response deadlines (ms, comma separated; max 4 values)<input value={budget} onChange={e => setBudget(e.target.value)} /></label>}
      {tab === 'Traceability' && <p>Each stable requirement ID is tied to this project and immutable contract version. Open a linked record below.</p>}
      {!(publicDemo && tab === 'Impact') && <Button variant="primary" disabled={action.isPending || (!publicDemo && tab === 'Recommendation' && !run) || (!publicDemo && tab === 'Regression' && (!base || !current))} onClick={() => action.mutate()}>{action.isPending ? 'Loading…' : publicDemo ? `View recorded ${tab.toLowerCase()} result` : executeLabel[tab]}</Button>}
      {action.isError && <InlineError message={action.error instanceof Error ? action.error.message : 'Analysis failed.'} onRetry={() => action.mutate()} />}
      {tab === 'Traceability' && result !== undefined && <TraceabilityRows result={result as { requirements?: TraceRequirement[]; unsupported_requirements?: { requirement_id: string; status: string }[] }} onOpenContract={onOpenContract} onOpenArtifact={onOpenArtifact} onOpenScenario={onOpenScenario} onOpenRun={onOpenRun} onOpenRecommendation={handleOpenRecommendation} publicDemo={publicDemo} />}
      {tab !== 'Traceability' && result !== undefined && <pre className="intelligence-result" aria-label={`${tab} result`}>{JSON.stringify(result, null, 2)}</pre>}
    </Panel>
    <p className="muted-note">Timing data is descriptive. QNX VirtualBox observations do not establish physical hard real-time guarantees.</p>
  </div>;
}

function TraceabilityRows({ result, onOpenContract, onOpenArtifact, onOpenScenario, onOpenRun, onOpenRecommendation, publicDemo = false }: {
  result: { requirements?: TraceRequirement[]; unsupported_requirements?: { requirement_id: string; status: string }[] };
  onOpenContract: (digest: string) => void; onOpenArtifact: (name: string) => void;
  onOpenScenario: (scenario: string, runId?: string) => void; onOpenRun: (id: string, destination?: 'verification' | 'counterexample' | 'timeline') => void;
  onOpenRecommendation: (id: string) => void; publicDemo?: boolean;
}) {
  if (!result.requirements?.length) return <p className="muted-note">No supported requirements were returned for this contract version.</p>;
  return <div className="traceability-list" role="region" aria-label="Requirements traceability">
    {result.requirements.map((item) => <article className="traceability-row" key={item.requirement_id}>
      <div className="traceability-row-head"><code>{item.requirement_id}</code><span className={`trace-status trace-${item.evidence_status.toLowerCase()}`}>{item.status.replaceAll('_', ' ')}</span></div>
      <div className="traceability-path"><code>{item.contract_path}</code><span>Contract {item.digest.slice(0, 12)}</span></div>
      {!publicDemo && <div className="traceability-links">
        <button onClick={() => onOpenContract(item.digest)}>Contract</button>
        {item.generated_artifacts.filter((name) => ['system.c', 'plan.json', 'build-report.json'].includes(name)).map((name) => <button key={name} onClick={() => onOpenArtifact(name)}>{name}</button>)}
        {item.scenario_ids.map((name) => <button key={name} onClick={() => onOpenScenario(name, item.native_run_ids[0])}>{name} scenario</button>)}
        {item.native_run_ids.map((id) => <span className="trace-link-group" key={id}><button onClick={() => onOpenRun(id, 'verification')}>Run {id.slice(0, 8)} · {item.independent_verdicts[id] ?? 'verdict unavailable'}</button><button onClick={() => onOpenRun(id, 'timeline')}>Evidence events {id.slice(0, 8)}</button></span>)}
        {item.counterexample_run_ids.map((id) => <button key={`ce-${id}`} onClick={() => onOpenRun(id, 'counterexample')}>Counterexample {id.slice(0, 8)}</button>)}
        {item.recommendation_run_ids.map((id) => <button key={`rec-${id}`} onClick={() => onOpenRecommendation(id)}>Recommendation {id.slice(0, 8)}</button>)}
        {!item.generated_artifacts.length && !item.scenario_ids.length && !item.native_run_ids.length && <span className="muted-note">No generated or verification evidence is linked yet.</span>}
      </div>}
      {publicDemo && <p className="muted-note">Archived traceability output. Open links are disabled because this record's contract digest is historical.</p>}
    </article>)}
    {result.unsupported_requirements?.length ? <section className="traceability-unsupported"><h3>Unsupported scope</h3>{result.unsupported_requirements.map((item) => <div key={item.requirement_id}><code>{item.requirement_id}</code><span>{item.status}</span></div>)}</section> : null}
  </div>;
}
