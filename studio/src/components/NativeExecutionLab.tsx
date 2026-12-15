import { useQuery } from '@tanstack/react-query';
import { Activity, Ban, CheckCircle2, CircleAlert, HardDrive, Play, RefreshCw, TerminalSquare, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../api';
import type { Diagnostic, RunEventLog, RunSummary, SystemSpec } from '../types';
import { formatDate } from '../format';
import { Badge, Button, InlineError, Loading, PageTitle, Panel, StatusPill } from './ui';

const STAGE_ORDER = ['START', 'GENERATE', 'BUILD', 'EXECUTE', 'VERIFY', 'COMPLETE'];

export function NativeExecutionLab({ spec, interfaceId, activeRunId, activeRun, logs, diagnostics, scenarios, onScenarios, variants, onVariants,
  dirty, canExecute, readiness, busy, onInterface, onRepeats, repeats, onBuild, onRun, onSetActiveRun,
  onCancel, onRefreshReadiness, publicDemo = false }: {
  spec: SystemSpec; interfaceId: string; scenarios: string[]; onScenarios: (value: string[]) => void; variants: string[]; onVariants: (value: string[]) => void; activeRunId?: string; activeRun?: RunSummary & { verification?: { result: string; scenario_results?: { scenario: string }[] } };
  logs?: RunEventLog; diagnostics: Diagnostic[]; dirty: boolean; canExecute: boolean;
  readiness?: { sdk: { status: string; detail?: string | null }; target: { status: string; release?: string; architecture?: string; detail?: string } };
  busy: string | null; repeats: number; onRepeats: (value: number) => void;
  onInterface: (id: string) => void; onBuild: () => void; onRun: () => void;
  onSetActiveRun: (id: string) => void; onCancel: () => void; onRefreshReadiness: () => void; publicDemo?: boolean;
}) {
  const [historyFilter, setHistoryFilter] = useState('all');
  const history = useQuery({ queryKey: ['runs', spec.system_id], queryFn: () => api.history(spec.system_id, 30), refetchInterval: 12_000 });
  const selected = spec.interfaces.find((item) => item.id === interfaceId) ?? spec.interfaces[0];
  const inProgress = activeRun && ['PENDING', 'RUNNING'].includes(activeRun.status);
  const completedScenarios = activeRun?.verification?.scenario_results?.map((item) => item.scenario) ?? [];
  const stages = logs?.events.map((event) => event.stage) ?? [];
  const latestStage = [...stages].reverse().find((stage) => STAGE_ORDER.includes(stage)) ?? '';
  const progressIndex = Math.max(0, STAGE_ORDER.indexOf(latestStage));
  const filteredHistory = useMemo(() => (history.data?.runs ?? []).filter((run) => historyFilter === 'all' || run.status === historyFilter), [history.data?.runs, historyFilter]);
  return <div className="workspace-page">
    <PageTitle eyebrow="NATIVE TOOLCHAIN / QNX LAB" title="Native execution lab" description={publicDemo ? 'Inspect completed historical QNX runs and their evidence. This hosted page has no target connection.' : 'Choose supported scenarios and implementations for a bounded run on the allowlisted QNX target.'} actions={!publicDemo && <Button onClick={onRefreshReadiness}><RefreshCw size={14} /> Recheck readiness</Button>} />
    {publicDemo && <div className="connection-banner" role="status">Recorded native evidence only. Run locally with the installation guide to build or execute on a QNX target.</div>}
    <div className="target-strip">
      <div className="target-strip-title"><span className={`readiness-dot ${readiness?.target.status === 'ready' ? 'online' : 'offline'}`} /><div><strong>{publicDemo ? 'QNX target' : 'qnx-lab'}</strong><small>{publicDemo ? 'No public target connection' : 'Configured target · allowlisted'}</small></div></div>
      <div className="target-fact"><span>Connection</span><StatusPill status={readiness?.target.status ?? 'checking'} /></div>
      <div className="target-fact"><span>QNX release</span><strong>{readiness?.target.release ?? '—'}</strong></div>
      <div className="target-fact"><span>Architecture</span><strong>{readiness?.target.architecture ?? '—'}</strong></div>
      <div className="target-fact"><span>SDK compiler</span><StatusPill status={readiness?.sdk.status ?? 'checking'} /></div>
    </div>
    {!publicDemo && (readiness?.target.status !== 'ready' || readiness.sdk.status !== 'ready') && <div className="callout callout-danger"><CircleAlert size={17} /><div><strong>Native target is not ready.</strong><span>{readiness?.target.detail || readiness?.sdk.detail || 'Readiness is still being checked.'} Execution remains disabled until both SDK and target report ready.</span></div></div>}
    {dirty && <div className="callout callout-warning"><CircleAlert size={17} /><div><strong>Draft changes are not saved.</strong><span>Save and validate the draft before building or executing.</span></div></div>}
    <div className="lab-grid">
      <Panel className="run-config" title={publicDemo ? "Recorded run configuration" : "Configure native run"} subtitle={publicDemo ? "Read-only view of the saved evidence matrix. These options do not start a run." : "Only saved and valid contract semantics can reach qnx-lab."}>
        <div className="field-row"><label htmlFor="run-interface">Contract interface</label><select id="run-interface" value={selected?.id ?? ''} onChange={(e) => onInterface(e.target.value)}>{spec.interfaces.map((item) => <option key={item.id}>{item.id}</option>)}</select></div>
        <div className="field-row"><label htmlFor="run-repeat">Repeats per scenario and variant</label><div className="range-field"><input id="run-repeat" type="range" min="1" max="5" value={repeats} disabled={publicDemo} onChange={(e) => onRepeats(Number(e.target.value))} /><output htmlFor="run-repeat">{repeats}</output></div></div>
        <fieldset className="scenario-select"><legend>Scenarios to execute</legend>{selected?.verification.map((scenario) => <label key={scenario}><input type="checkbox" checked={scenarios.includes(scenario)} disabled={publicDemo || (scenarios.length === 1 && scenarios.includes(scenario))} onChange={(event) => onScenarios(event.target.checked ? [...scenarios, scenario] : scenarios.filter((item) => item !== scenario))} />{scenario === 'normal' ? 'Normal response' : 'Deliberate incorrect response'}</label>)}</fieldset>
        <fieldset className="scenario-select"><legend>Implementations to execute</legend>{(['system_sync', 'system_worker'] as const).map((variant) => <label key={variant}><input type="checkbox" checked={variants.includes(variant)} disabled={publicDemo || (variants.length === 1 && variants.includes(variant))} onChange={(event) => onVariants(event.target.checked ? [...variants, variant] : variants.filter((item) => item !== variant))} />{variant === 'system_sync' ? 'Synchronous' : 'Worker'} · {variant}</label>)}</fieldset>
        <div className="run-matrix"><div className="run-matrix-head"><strong>{publicDemo ? "Recorded execution matrix" : "Compiled execution matrix"}</strong><span>{publicDemo ? "Historical evidence" : "Contract generated"}</span></div><div>{selected?.verification.filter((scenario) => scenarios.includes(scenario)).map((scenario) => <span className="matrix-chip" key={scenario}><span className={scenario === 'incorrect_response' ? 'matrix-fault' : 'matrix-normal'} />{scenario}</span>)}</div><div>{(['system_sync', 'system_worker'] as const).filter((variant) => variants.includes(variant)).map((variant) => <span className="matrix-chip" key={variant}><span className="variant-square" />{variant}</span>)}</div><p>{scenarios.length * variants.length * repeats} native process-pair invocations · hard cap 20</p></div>
        {!canExecute && !dirty && diagnostics.some((item) => item.severity === 'error') && <div className="callout callout-danger compact"><CircleAlert size={16} /><span>Validation errors block native execution.</span></div>}
        <div className="run-actions">{publicDemo ? <Button variant="primary" onClick={() => activeRunId && onSetActiveRun(activeRunId)} disabled={!activeRunId}><Play size={15} /> Explore recorded run</Button> : <><Button onClick={onBuild} disabled={Boolean(busy) || dirty || !canExecute || readiness?.sdk.status !== 'ready'}><HardDrive size={15} /> Build both variants</Button><Button variant="primary" onClick={onRun} disabled={Boolean(busy) || dirty || !canExecute || readiness?.target.status !== 'ready' || readiness.sdk.status !== 'ready'}><Play size={15} /> Run native scenarios</Button></>}</div>
        <div className="local-boundary-note"><Zap size={14} /> {publicDemo ? "Historical data only · no SSH or native command is available" : "Fixed command set · strict SSH host key · fixed MAC · bounded runs"}</div>
      </Panel>
      <Panel className="active-run-panel" title="Run monitor" subtitle={activeRunId ? `Run ${activeRunId}` : publicDemo ? 'Recorded run details' : 'Status and logs are read from the engineering API'} action={activeRun && <StatusPill status={activeRun.status} />}>
        {!activeRunId && <div className="run-empty"><TerminalSquare size={25} /><strong>Awaiting a run</strong><span>Submitted jobs and their target logs appear here. A page refresh restores the most recent run.</span></div>}
        {activeRunId && !activeRun && <Loading label="Recovering run status from local history" />}
        {activeRun && <>
          {inProgress && <div className="stage-track" aria-label="Actual workflow progress">
            {['Generate', 'Build', 'Execute', 'Verify'].map((stage) => { const index = STAGE_ORDER.indexOf(stage.toUpperCase()); const done = progressIndex > index; const current = progressIndex === index; return <div className={`stage-step ${done ? 'done' : ''} ${current ? 'current' : ''}`} key={stage}><span>{done ? <CheckCircle2 size={14} /> : current ? <Activity size={14} /> : index + 1}</span><small>{stage}</small></div>; })}
          </div>}
          {activeRun.status === 'BLOCKED' && <div className="callout callout-danger"><CircleAlert size={16} /><div><strong>Run blocked</strong><span>{activeRun.error || 'The native workflow could not complete.'} Confirm SDK readiness and qnx-lab connectivity, then retry.</span></div></div>}
          {activeRun.status === 'FAIL' && <div className="callout callout-danger"><CircleAlert size={16} /><div><strong>Contract violation was not accepted as a passing experiment.</strong><span>Open Verification Studio to see scenario verdicts and evidence completeness.</span></div></div>}
          {activeRun.status === 'PASS' && <div className="callout callout-success"><CheckCircle2 size={17} /><div><strong>Native evidence verified.</strong><span>{completedScenarios.includes('normal') && completedScenarios.includes('incorrect_response') ? 'Normal scenarios passed and the deliberate negative test was detected.' : completedScenarios.includes('normal') ? 'The selected normal scenario passed on the target.' : completedScenarios.includes('incorrect_response') ? 'The selected deliberate incorrect response was detected as expected.' : 'The selected native experiment passed independent verification.'}</span></div></div>}
          <div className="run-meta-grid"><div><span>Contract</span><strong>{activeRun.interface_id}</strong></div><div><span>Submitted</span><strong>{formatDate(activeRun.created_utc)}</strong></div><div><span>Scope</span><strong>QNX · {readiness?.target.release ?? '8.0.x'}</strong></div></div>
          {inProgress && activeRun.status === 'PENDING' && <Button variant="quiet" onClick={onCancel}><Ban size={14} /> Cancel if still queued</Button>}
        </>}
        <div className="run-log-title"><span>Workflow events</span><span>API records</span></div>
        {logs?.events.length ? <div className="workflow-log" role="log" aria-label="Native workflow progress logs" aria-live="polite">{logs.events.map((event, index) => <div key={`${event.stage}-${event.created_utc}-${index}`} className="workflow-log-row"><time>{event.created_utc ? new Date(event.created_utc).toLocaleTimeString() : 'Recorded'}</time><Badge tone={event.stage === 'ERROR' ? 'danger' : event.stage === 'COMPLETE' ? 'supported' : 'neutral'}>{event.stage}</Badge><span>{event.message}</span></div>)}</div> : activeRunId ? <Loading label="Waiting for recorded workflow events" /> : null}
        {logs?.error && <div className="log-error">{logs.error}</div>}
      </Panel>
    </div>
    <Panel className="run-history-panel" title="Native run history" subtitle={publicDemo ? "Sanitized historical records; results are not current target status." : "Persisted runs for this project; past results are not current target status."} action={<select className="history-filter" value={historyFilter} onChange={(e) => setHistoryFilter(e.target.value)} aria-label="Filter run history by status"><option value="all">All results</option>{['PASS', 'FAIL', 'BLOCKED', 'INCONCLUSIVE', 'CANCELLED'].map((value) => <option key={value}>{value}</option>)}</select>}>
      {history.isLoading ? <Loading /> : history.isError ? <InlineError message="Could not retrieve project run history." onRetry={() => void history.refetch()} /> : filteredHistory.length ? <div className="table-wrap"><table><thead><tr><th>Run</th><th>Interface</th><th>Status</th><th>Counterexample</th><th>Created</th><th /></tr></thead><tbody>{filteredHistory.map((run) => <tr key={run.run_id} className={run.run_id === activeRunId ? 'selected-row' : ''}><td><code>{run.run_id.slice(0, 12)}…</code></td><td>{run.interface_id}</td><td><StatusPill status={run.status} /></td><td>{run.has_counterexample ? <Badge tone="warning">Available</Badge> : '—'}</td><td>{formatDate(run.created_utc)}</td><td><button className="text-button" onClick={() => onSetActiveRun(run.run_id)}>Open run</button></td></tr>)}</tbody></table></div> : <div className="history-empty">No runs match this filter.</div>}
    </Panel>
  </div>;
}
