import { useQuery } from '@tanstack/react-query';
import { Archive, ArrowRight, FileClock, FileSearch, Fingerprint, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { api, downloadBlob } from '../api';
import type { RunSummary, SystemSpec, VerificationReport } from '../types';
import { formatDate } from '../format';
import { Badge, Button, EmptyState, InlineError, Loading, PageTitle, Panel, StatusPill } from './ui';

export function EvidenceStudio({ systemId, activeRunId, activeRun, spec, report, onSelectRun, onOpenTimeline, onOpenCounterexample, publicDemo = false }: {
  systemId?: string; activeRunId?: string; activeRun?: RunSummary; spec?: SystemSpec; report?: VerificationReport;
  onSelectRun: (id: string) => void; onOpenTimeline: () => void; onOpenCounterexample: () => void; publicDemo?: boolean;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const history = useQuery({ queryKey: ['runs', systemId], queryFn: () => api.history(systemId, 100), enabled: Boolean(systemId), refetchInterval: 20_000 });
  const evidence = useQuery({ queryKey: ['evidence', activeRunId], queryFn: () => api.evidence(activeRunId!), enabled: Boolean(activeRunId) });
  const exportEvidence = async () => {
    if (!activeRunId) return;
    setExporting(true); setExportError(null);
    try { downloadBlob(await api.export(activeRunId), `aegis-${activeRunId}.${publicDemo ? 'json' : 'zip'}`); }
    catch (error) { setExportError(error instanceof Error ? error.message : 'Evidence export failed.'); }
    finally { setExporting(false); }
  };
  const bundle = evidence.data;
  return <div className="workspace-page">
    <PageTitle eyebrow="EVIDENCE / PROVENANCE" title="Evidence studio" description="Inspect persisted run provenance and derived results. Raw evidence and reports are separate immutable artifacts." actions={<>
      {activeRunId && <Button onClick={onOpenTimeline}><FileSearch size={14} /> Event timeline</Button>}
      {activeRun?.has_counterexample && <Button onClick={onOpenCounterexample}>Counterexample <ArrowRight size={14} /></Button>}
      <Button variant="primary" disabled={!activeRunId || exporting} onClick={() => void exportEvidence()}><Archive size={15} /> {exporting ? 'Preparing export…' : publicDemo ? 'Download sanitized evidence JSON' : 'Export evidence ZIP'}</Button>
    </>} />
    {exportError && <InlineError message={exportError} />}
    <div className="evidence-layout">
      <Panel className="evidence-run-list" title="Run history" subtitle={`${history.data?.runs.length ?? 0} records · latest 100`}>
        {history.isLoading && <Loading label="Loading persisted run history" />}
        {history.isError && <InlineError message="Could not load persisted evidence history." onRetry={() => void history.refetch()} />}
        {!history.isLoading && !history.isError && !history.data?.runs.length && <EmptyState title="No saved execution evidence" detail="Run a native scenario from the Native Lab. Host tests are not included as native runs." />}
        <div className="evidence-run-scroll">{history.data?.runs.map((run) => <RunListItem key={run.run_id} run={run} selected={run.run_id === activeRunId} onSelect={() => onSelectRun(run.run_id)} />)}</div>
      </Panel>
      <div className="evidence-detail-column">
        {!activeRun && <Panel><EmptyState title="Choose a run record" detail="The evidence inspector only shows saved backend records. Historical runs are labeled as historical." /></Panel>}
        {activeRun && <>
          <Panel className="evidence-record" title="Run record" subtitle="Source contract version and backend status" action={<StatusPill status={report?.result ?? activeRun.status} />}>
            <div className="evidence-record-grid"><div><span>Run identifier</span><code>{activeRun.run_id}</code></div><div><span>System</span><strong>{activeRun.system_id}</strong></div><div><span>Contract digest</span><code>{activeRun.system_digest}</code></div><div><span>Interface</span><strong>{activeRun.interface_id}</strong></div><div><span>Created</span><strong>{formatDate(activeRun.created_utc)}</strong></div><div><span>Updated</span><strong>{formatDate(activeRun.updated_utc)}</strong></div><div><span>Origin</span><Badge tone="supported">QNX native · qnx-lab</Badge></div><div><span>Counterexample</span>{activeRun.has_counterexample ? <Badge tone="warning">Preserved</Badge> : 'None'}</div></div>
            {activeRun.error && <div className="log-error">{activeRun.error}</div>}
          </Panel>
          <Panel className="evidence-provenance-panel" title="Native bundle provenance" subtitle="Raw fields from the run archive, excluding filesystem paths.">
            {evidence.isLoading && <Loading label="Reading immutable native bundle" />}
            {evidence.isError && <InlineError message="Raw evidence bundle is unavailable." onRetry={() => void evidence.refetch()} />}
            {bundle && <div className="evidence-record-grid"><div><span>Evidence origin</span><code>{bundle.origin}</code></div><div><span>Target release</span><strong>{bundle.target.release}</strong></div><div><span>Target architecture</span><strong>{bundle.target.uname.includes('x86_64') ? 'x86_64' : 'Not confirmed'}</strong></div><div><span>Execution matrix</span><strong>{bundle.runs.length} invocations · {bundle.repeats} repeats</strong></div><div><span>Raw events parsed</span><strong>{bundle.runs.reduce((sum, row) => sum + row.stdout.split(/\r?\n/).filter((line) => line.includes('"event_id"')).length, 0)}</strong></div><div><span>Raw evidence</span><Badge tone="supported">Available</Badge></div></div>}
          </Panel>
          <Panel className="evidence-derived-panel" title="Derived verification" subtitle="Deterministic report returned by the backend checker.">
            {report ? <div className="derived-summary"><div className="derived-verdict"><ShieldCheck size={20} /><span><strong>{report.result}</strong><small>{report.evidence_complete ? 'Evidence completeness confirmed' : 'Evidence is incomplete'}</small></span></div><div className="derived-facts"><div><span>Scenario records</span><strong>{report.scenario_results.length}</strong></div><div><span>Comparison variants</span><strong>{Object.keys(report.comparison).length}</strong></div><div><span>Counterexample</span><strong>{report.counterexample ? 'Yes' : 'No'}</strong></div></div></div> : <div className="partial-note"><FileClock size={16} /> Verification report is not available for this run.</div>}
          </Panel>
          <Panel className="evidence-hashes-panel" title="Artifact hashes" subtitle="SHA-256 from the native bundle and contract-generated files.">
            {bundle ? <div className="hash-list"><div><Fingerprint size={14} /><span>system digest</span><code>{bundle.system_sha256}</code></div>{Object.entries(bundle.binary_sha256).map(([name, digest]) => <div key={name}><Fingerprint size={14} /><span>{name}</span><code>{digest}</code></div>)}</div> : <div className="partial-note">Hashes will appear when the raw bundle is available.</div>}
            <p className="field-help">{spec ? `Current workspace spec: ${spec.system_id}. Run digest: ${activeRun.system_digest}.` : 'Open the saved contract version to inspect current relationships.'} Generated source and plan are available in Compiler Studio.</p>
          </Panel>
        </>}
      </div>
    </div>
  </div>;
}

function RunListItem({ run, selected, onSelect }: { run: RunSummary; selected: boolean; onSelect: () => void }) {
  return <button className={`evidence-run-item ${selected ? 'selected' : ''}`} onClick={onSelect} aria-pressed={selected}>
    <div className="evidence-run-item-top"><code>{run.run_id.slice(0, 12)}…</code><StatusPill status={run.status} /></div>
    <div className="evidence-run-item-bottom"><span>{run.interface_id}</span><time>{formatDate(run.created_utc)}</time></div>
    <div className="evidence-run-item-foot"><span>{run.has_counterexample ? <Badge tone="warning">Counterexample</Badge> : 'Native run'}</span><span>{run.system_digest.slice(0, 8)}</span></div>
  </button>;
}
