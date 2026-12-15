import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Play, ShieldAlert } from 'lucide-react';
import { api } from '../api';
import type { Counterexample, RunSummary } from '../types';
import { formatNs } from '../format';
import { Badge, Button, CopyButton, EmptyState, InlineError, Loading, PageTitle, Panel } from './ui';

function CliReproduction({ cex }: { cex: Counterexample }) {
  const source = cex.system_sha256 === '771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd'
    ? 'examples\\industrial_control\\system.json' : 'examples\\industrial_control\\system.json';
  const command = `scripts\\phase01_run.cmd ${source} --interface ${cex.interface_id}`;
  return <div className="reproduction-box"><div><span>REPRODUCTION · CLI</span><CopyButton value={command} label="Copy command" /></div><code>{command}</code><p>The replay compiles and runs both implementation variants with all scenarios declared by the contract. A new native run ID is created; this saved counterexample remains unchanged.</p></div>;
}

export function CounterexampleStudio({ run, onReproduce, canReproduce, busy, publicDemo = false }: {
  run?: RunSummary; onReproduce: (newRunId: string) => void; canReproduce: boolean; busy: boolean; publicDemo?: boolean;
}) {
  const query = useQuery({ queryKey: ['counterexample', run?.run_id], queryFn: () => api.counterexample(run!.run_id), enabled: Boolean(run?.has_counterexample) });
  const cex = query.data;
  const reproduction = useMutation({ mutationFn: () => api.reproduce(run!.run_id), onSuccess: result => onReproduce(result.run_id) });
  const reproductionStatus = useQuery({ queryKey: ['reproduction', reproduction.data?.run_id], queryFn: () => api.reproduction(reproduction.data!.run_id), enabled: Boolean(reproduction.data?.run_id), refetchInterval: query => ['PENDING', 'RUNNING'].includes((query.state.data as { status?: string } | undefined)?.status ?? '') ? 1500 : false });
  return <div className="workspace-page">
    <PageTitle eyebrow="REPRODUCIBLE FAILURE / NATIVE EVIDENCE" title="Counterexample studio" description={publicDemo ? 'Inspect a recorded native contract violation and its original event trace. No fresh target execution occurs here.' : 'Evidence-based reproduction of an observed native contract violation. No symbolic exploration or minimization is claimed.'} actions={cex && !publicDemo && <Button variant="primary" onClick={() => reproduction.mutate()} disabled={!canReproduce || busy || reproduction.isPending}><Play size={15} /> Reproduce this failure</Button>} />
    {publicDemo && cex && <div className="connection-banner" role="status">Recorded failure trace from Phase 04 run 68a4bc7e732e418abe585475c99c038c. Reproduction requires a local QNX SDK and target.</div>}
    {reproduction.isError && <InlineError message={reproduction.error instanceof Error ? reproduction.error.message : 'Reproduction could not be submitted.'} onRetry={() => reproduction.mutate()} />}
    {reproductionStatus.data && <div role="status" className="counterexample-alert"><div><div className="eyebrow">NEW NATIVE RUN · {reproductionStatus.data.outcome}</div><strong>Original evidence preserved</strong><span>Run {reproductionStatus.data.run_id}</span></div><Badge tone={reproductionStatus.data.outcome === 'REPRODUCED' ? 'danger' : 'neutral'}>{reproductionStatus.data.outcome}</Badge></div>}
    {!run && <EmptyState title="Select a run with a detected violation" detail="Open a run from Native Lab or Evidence Studio to inspect its counterexample artifact." />}
    {run && !run.has_counterexample && <EmptyState title="This run has no counterexample" detail="Choose a run where the incorrect_response scenario produced a violation artifact." />}
    {run?.has_counterexample && query.isLoading && <Loading label="Loading counterexample artifact" />}
    {run?.has_counterexample && query.isError && <InlineError message={query.error instanceof Error ? query.error.message : 'Counterexample is unavailable.'} onRetry={() => void query.refetch()} />}
    {cex && <>
      <div className="counterexample-alert"><div className="counterexample-alert-icon"><ShieldAlert size={20} /></div><div><div className="eyebrow">VERIFIED NATIVE COUNTEREXAMPLE</div><strong>{cex.interface_id} violated its response contract</strong><span>{cex.reproduction}</span></div><Badge tone="danger">Contract FAIL</Badge></div>
      <div className="counterexample-grid"><Panel title="Expected behavior" subtitle={cex.expected.behavior}><div className="value-compare expected"><span>Expected response</span><strong>{cex.expected.response_value}</strong></div><div className="contract-line"><span>Contract digest</span><code>{cex.system_sha256}</code></div><div className="contract-line"><span>Interface</span><code>{cex.interface_id}</code></div></Panel>
        <Panel title="Observed behavior" subtitle={cex.observed.behavior}><div className="value-compare observed"><span>Observed response</span><strong>{cex.observed.response_value}</strong></div><div className="contract-line"><span>Variant</span><code>{cex.variant}</code></div><div className="contract-line"><span>Scenario</span><Badge tone="warning">{cex.scenario}</Badge></div><div className="contract-line"><span>Native target</span><code>{cex.target.release} · {cex.target.uname.includes('x86_64') ? 'x86_64' : 'unknown architecture'}</code></div></Panel></div>
      <Panel className="counterexample-events" title="Supporting native events" subtitle={`${cex.events.length} source events retained from the original run trace`}>
        <div className="table-wrap"><table><thead><tr><th>Event ID</th><th>Process role</th><th>Event</th><th>Value</th><th>Relative time</th><th>errno</th></tr></thead><tbody>{cex.events.map((event, index) => <tr key={`${event.event_id}-${index}`} className={/detected|response_received/i.test(event.event) ? 'violation-row' : ''}><td><code>{event.event_id}</code></td><td><Badge>{event.role} · pid {event.pid}</Badge></td><td>{event.event.replaceAll('_', ' ')}</td><td><strong>{event.data}</strong></td><td>{formatNs(event.ns - cex.events[0].ns)}</td><td>{event.errno || '—'}</td></tr>)}</tbody></table></div>
        <div className="artifact-hash-line"><span>{cex.variant} SHA-256</span><code>{cex.binary_sha256}</code><CopyButton value={cex.binary_sha256} label="Copy hash" /></div>
      </Panel>
      {!publicDemo && <CliReproduction cex={cex} />}
      <p className="minimization-note"><AlertTriangle size={14} /> {cex.minimization}. This artifact preserves the target trace and does not claim automatic minimization.</p>
    </>}
  </div>;
}
