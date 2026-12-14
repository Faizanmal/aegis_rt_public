import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { ArrowDownRight, ArrowUpRight, CircleHelp, Info } from 'lucide-react';
import type { RawEvidence, RunSummary, VerificationReport } from '../types';
import { formatDate, formatNs } from '../format';
import { Badge, EmptyState, PageTitle, Panel, StatusPill } from './ui';

export function DesignExplorer({ run, report, evidence, onOpenTimeline }: {
  run?: RunSummary; report?: VerificationReport; evidence?: RawEvidence; onOpenTimeline: () => void;
}) {
  const [variant, setVariant] = useState<'all' | 'system_sync' | 'system_worker'>('all');
  const evidenceQuery = useQuery({ queryKey: ['evidence', run?.run_id], queryFn: () => api.evidence(run!.run_id), enabled: Boolean(run?.run_id) && !evidence, staleTime: 60_000 });
  const nativeEvidence = evidence ?? evidenceQuery.data;
  if (!report) return <div className="workspace-page"><PageTitle eyebrow="IMPLEMENTATION DESIGN / COMPARISON" title="Design explorer" description="Compare actual native measurements for the selected saved contract." /><EmptyState title="No comparison to inspect" detail="Choose a completed run from Evidence Studio. Historical comparison values are never preloaded as current results." /></div>;
  const selectedVariants = variant === 'all' ? Object.entries(report.comparison) : Object.entries(report.comparison).filter(([name]) => name === variant);
  const syncMedian = report.comparison.system_sync?.response_ns.median;
  const workerMedian = report.comparison.system_worker?.response_ns.median;
  const delta = syncMedian && workerMedian ? ((workerMedian - syncMedian) / syncMedian) * 100 : null;
  return <div className="workspace-page">
    <PageTitle eyebrow="IMPLEMENTATION DESIGN / COMPARISON" title="Design explorer" description="Compare measurements calculated from QNX evidence for semantically equivalent generated variants." actions={<><label className="variant-select"><span>Show implementation</span><select value={variant} onChange={(e) => setVariant(e.target.value as typeof variant)}><option value="all">Both variants</option><option value="system_sync">system_sync</option><option value="system_worker">system_worker</option></select></label><button className="text-button" onClick={onOpenTimeline}>Open native timeline</button></>} />
    <div className="comparison-context"><div><span>System digest</span><code>{nativeEvidence?.system_sha256 ?? 'Loading evidence digest'}</code></div><div><span>QNX environment</span><strong>{report.target_provenance?.release ?? 'Unknown'} · x86_64 VM</strong></div><div><span>Run date</span><strong>{formatDate(run?.created_utc)}</strong></div><div><span>Evidence completeness</span><StatusPill status={report.evidence_complete ? 'complete' : 'incomplete'} /></div></div>
    <div className="implementation-grid">{selectedVariants.map(([name, result]) => <Panel key={name} className={`implementation-panel impl-${name}`} title={name} subtitle={name === 'system_sync' ? 'Server replies inline on the synchronous path' : 'Server reply work is dispatched to a worker thread'}>
      <div className="implementation-correctness"><div><span className="implementation-check"><StatusPill status={result.normal_passes > 0 ? 'PASS' : 'INCONCLUSIVE'} /></span><span><strong>Normal response</strong><small>{result.normal_passes} passing measurements</small></span></div><div><span><StatusPill status={result.fault_detected > 0 ? 'detected' : 'INCONCLUSIVE'} /></span><span><strong>Injected response fault</strong><small>{result.fault_detected} verified detections</small></span></div></div>
      <div className="measurement-table"><div className="measurement-head"><span>Measurement</span><span>Samples</span><span>Minimum</span><span>Median</span><span>Maximum</span></div>{([['Blocking duration', result.blocking_ns], ['Response duration', result.response_ns], ['Sample age', result.age_ns]] as const).map(([label, value]) => <div className="measurement-row" key={label}><strong>{label}</strong><span>{value.count}</span><span>{formatNs(value.min)}</span><span className="median-value">{formatNs(value.median)}</span><span>{formatNs(value.max)}</span></div>)}</div>
      <div className="implementation-foot"><Info size={14} /> Measurements use native monotonic timestamps in nanoseconds, converted here to μs/ms.</div>
    </Panel>)}</div>
    {variant === 'all' && <Panel title="Relative response median" subtitle="A descriptive difference between these measurements, not a regression claim or a performance guarantee.">
      {delta !== null ? <div className="delta-summary"><div className={`delta-value ${delta > 0 ? 'delta-slower' : 'delta-faster'}`}>{delta > 0 ? <ArrowUpRight size={21} /> : <ArrowDownRight size={21} />}{Math.abs(delta).toFixed(1)}%</div><div><strong>worker median relative to sync</strong><span>{formatNs(workerMedian)} versus {formatNs(syncMedian)} across the available samples.</span></div><div className="delta-badge"><Badge tone="warning"><CircleHelp size={12} /> VM sample · no controlled baseline</Badge></div></div>
        : <div className="partial-note">Both implementation medians are required to calculate a comparison.</div>}
    </Panel>}
    <Panel title="Scenario-level outcome" subtitle="Expected negative tests are distinguished from unexpected defects."><div className="table-wrap"><table><thead><tr><th>Scenario</th><th>Variant</th><th>Repeat</th><th>Contract verdict</th><th>Test result</th><th>Response</th><th>Outcome interpretation</th></tr></thead><tbody>{report.scenario_results.filter((row) => variant === 'all' || row.variant === variant).map((row, index) => <tr key={`${row.variant}-${row.scenario}-${row.repeat}-${index}`}><td>{row.scenario}</td><td><code>{row.variant}</code></td><td>{row.repeat}</td><td><StatusPill status={row.verdict} /></td><td><StatusPill status={row.test_result} /></td><td>{formatNs(row.response_ns)}</td><td>{row.scenario === 'incorrect_response' && row.test_result === 'PASS' ? 'Expected fault observed and checked' : row.verdict === 'PASS' ? 'Contract behavior verified' : row.reason}</td></tr>)}</tbody></table></div><div className="comparison-footnote">{report.limitations.join(' ')}</div></Panel>
  </div>;
}
