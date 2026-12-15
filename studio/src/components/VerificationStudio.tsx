import { CircleHelp, Info, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { RawEvidence, RunSummary, SystemSpec, VerificationReport } from '../types';
import { eventsByRun, formatDate, formatNs } from '../format';
import { Badge, EmptyState, Metric, PageTitle, Panel, StatusPill } from './ui';

function eventValue(evidence: RawEvidence | undefined, row: VerificationReport['scenario_results'][number], eventName: string) {
  if (!evidence) return undefined;
  return eventsByRun(evidence, row.variant, row.scenario, row.repeat).find((event) => event.event === eventName)?.data;
}

export function VerificationStudio({ run, report, evidence, spec, onOpenTimeline, onOpenCounterexample, publicDemo = false }: {
  run?: RunSummary; report?: VerificationReport; evidence?: RawEvidence; spec?: SystemSpec; publicDemo?: boolean;
  onOpenTimeline: () => void; onOpenCounterexample: () => void;
}) {
  const [scenarioFilter, setScenarioFilter] = useState('all');
  const [variantFilter, setVariantFilter] = useState('all');
  const [verdictFilter, setVerdictFilter] = useState('all');
  const evidenceQuery = useQuery({ queryKey: ['evidence', run?.run_id], queryFn: () => api.evidence(run!.run_id), enabled: Boolean(run?.run_id) && !evidence, staleTime: 60_000 });
  const nativeEvidence = evidence ?? evidenceQuery.data;
  const results = report?.scenario_results ?? [];
  const filtered = useMemo(() => results.filter((row) => (scenarioFilter === 'all' || row.scenario === scenarioFilter)
    && (variantFilter === 'all' || row.variant === variantFilter)
    && (verdictFilter === 'all' || row.verdict === verdictFilter)), [results, scenarioFilter, variantFilter, verdictFilter]);
  const normals = results.filter((row) => row.scenario === 'normal' && row.verdict === 'PASS').length;
  const detections = results.filter((row) => row.scenario === 'incorrect_response' && row.test_result === 'PASS').length;
  const outcomeKind = report?.result === 'PASS' ? 'verified' : report?.result === 'FAIL' ? 'defect' : 'incomplete';
  return <div className="workspace-page">
    <PageTitle eyebrow="INDEPENDENT VERIFICATION" title="Verification studio" description={publicDemo ? 'Recorded verifier summary from the sanitized native run. A negative contract verdict on the deliberate fault is an expected passing test.' : 'Structured results from the backend checker. Expected fault detection is a passing test with a negative contract verdict.'} actions={run && <div className="run-context"><span>{publicDemo ? 'Recorded run' : 'Run'}</span><code>{run.run_id}</code><StatusPill status={report?.result ?? run.status} /></div>} />
    {publicDemo && <div className="connection-banner" role="status">The Phase 05 summary retains measurements and verdicts but omits raw event values. The separate Phase 04 counterexample view contains the 42-to-43 event trace.</div>}
    {!report && <EmptyState title="No verification report selected" detail="Select a completed native run in Evidence Studio or Native Lab. Missing evidence is never treated as a pass." />}
    {report && <>
      <div className={`verification-banner ${outcomeKind}`}><div className="verification-banner-icon">{outcomeKind === 'verified' ? <ShieldCheck size={22} /> : outcomeKind === 'defect' ? <ShieldAlert size={22} /> : <CircleHelp size={22} />}</div><div><div className="verification-banner-title"><strong>{report.result}</strong><span>{outcomeKind === 'verified' ? 'The checker verified the declared experiment.' : outcomeKind === 'defect' ? 'The checker found an unexpected contract failure.' : 'The evidence cannot support a complete pass.'}</span></div><p>{report.evidence_complete ? 'Evidence complete' : 'Evidence incomplete'}{report.target_provenance ? ` · ${report.target_provenance.release} · ${report.target_provenance.uname.includes('x86_64') ? 'x86_64' : 'target architecture not confirmed'}` : ' · target provenance unavailable'}{run ? ` · ${formatDate(run.created_utc)}` : ''}</p></div><div className="verification-banner-actions"><button className="text-button" onClick={onOpenTimeline}>Inspect event timeline</button>{report.counterexample && <button className="text-button" onClick={onOpenCounterexample}>Open counterexample</button>}</div></div>
      <div className="metrics-grid verify-metrics"><Metric label="Normal cases passed" value={normals} note="Observed on native target" tone="positive" /><Metric label="Injected faults detected" value={detections} note="Incorrect replies reported by client" tone="warning" /><Metric label="Scenario records" value={results.length} note={`${results.filter((row) => row.verdict === 'INCONCLUSIVE').length} inconclusive`} /><Metric label="Evidence" value={report.evidence_complete ? 'Complete' : 'Incomplete'} note="Raw provenance + event checks" tone={report.evidence_complete ? 'positive' : 'warning'} /></div>
      <Panel className="verification-results" title="Scenario verdicts" subtitle="FAIL on the intentional negative case means the runtime observed a contract violation; the test passes only when the checker confirms it." action={<div className="filter-row"><label>Scenario<select value={scenarioFilter} onChange={(e) => setScenarioFilter(e.target.value)}><option value="all">All scenarios</option><option>normal</option><option>incorrect_response</option></select></label><label>Variant<select value={variantFilter} onChange={(e) => setVariantFilter(e.target.value)}><option value="all">Both variants</option><option>system_sync</option><option>system_worker</option></select></label><label>Verdict<select value={verdictFilter} onChange={(e) => setVerdictFilter(e.target.value)}><option value="all">All verdicts</option>{['PASS', 'FAIL', 'BLOCKED', 'INCONCLUSIVE', 'NOT RUN'].map((x) => <option key={x}>{x}</option>)}</select></label></div>}>
        {filtered.length ? <div className="table-wrap"><table><thead><tr><th>Scenario</th><th>Variant</th><th>Verdict</th><th>Test outcome</th><th>Expected</th><th>Observed</th><th>Blocking</th><th>Response</th><th>Details</th></tr></thead><tbody>{filtered.map((row, index) => {
          const requestValue = eventValue(nativeEvidence, row, 'send_start') ?? eventValue(nativeEvidence, row, 'received');
          const observed = eventValue(nativeEvidence, row, 'response_received');
          const expected = requestValue ?? (publicDemo ? undefined : 42);
          const successfulNegative = row.scenario === 'incorrect_response' && row.test_result === 'PASS';
          return <tr key={`${row.variant}-${row.scenario}-${row.repeat}-${index}`}><td><Badge tone={row.scenario === 'incorrect_response' ? 'warning' : 'neutral'}>{row.scenario}</Badge><small className="table-subline">repeat {row.repeat}</small></td><td><code>{row.variant}</code></td><td><StatusPill status={row.verdict} /></td><td>{successfulNegative ? <Badge tone="supported">Expected violation detected</Badge> : <Badge tone={row.test_result === 'PASS' ? 'supported' : 'danger'}>{row.test_result}</Badge>}</td><td>{expected ?? 'Not present in evidence'}</td><td>{observed ?? 'Not present in evidence'}</td><td>{formatNs(row.blocking_ns)}</td><td>{formatNs(row.response_ns)}</td><td>{row.reason}</td></tr>;
        })}</tbody></table></div> : <div className="history-empty">No scenario records match these filters.</div>}
      </Panel>
      <div className="verification-bottom-grid"><Panel title="Target provenance"><div className="provenance-list">{Object.entries(report.target_provenance ?? {}).filter(([key]) => key !== 'artifact_directory').map(([key, value]) => <div key={key}><span>{key.replaceAll('_', ' ')}</span><code>{value}</code></div>)}</div><p className="field-help">Remote artifact directory is retained in the raw evidence bundle and is hidden in this summary.</p></Panel>
        <Panel title="Execution limitations"><ul className="limitations-list">{report.limitations.map((limit) => <li key={limit}><Info size={14} />{limit}</li>)}</ul>{spec && <p className="field-help">Contract: {spec.system_id} · interface count {spec.interfaces.length}. These results apply to the saved contract digest in the raw bundle.</p>}</Panel></div>
    </>}
  </div>;
}
