import { useQuery } from '@tanstack/react-query';
import { Activity, Info, Radio, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../api';
import { eventsByRun } from '../format';
import type { SystemSpec } from '../types';
import { Badge, CopyButton, EmptyState, InlineError, Loading, PageTitle, Panel } from './ui';

export function EvidenceTimeline({ runId, spec }: { runId?: string; spec?: SystemSpec }) {
  const evidence = useQuery({ queryKey: ['evidence', runId], queryFn: () => api.evidence(runId!), enabled: Boolean(runId) });
  const bundle = evidence.data;
  const invocations = bundle?.runs ?? [];
  const [invocationKey, setInvocationKey] = useState('');
  const invocation = invocations.find((item) => `${item.variant}:${item.scenario}:${item.repeat}` === invocationKey) ?? invocations[0];
  const events = useMemo(() => invocation && bundle ? eventsByRun(bundle, invocation.variant, invocation.scenario, invocation.repeat) : [], [bundle, invocation]);
  const timeOrigin = events[0]?.ns ?? 0;
  return <div className="workspace-page">
    <PageTitle eyebrow="EVIDENCE / NATIVE EVENTS" title="Evidence timeline" description="Event timing is relative to the first record inside one native invocation; timestamps are from a monotonic clock." actions={bundle && <div className="run-context"><span>Run</span><code>{bundle.run_id}</code></div>} />
    {!runId && <EmptyState title="Choose a native run" detail="Open a run from Native Lab or Evidence Studio to inspect its raw instrumentation events." />}
    {runId && evidence.isLoading && <Loading label="Loading immutable target evidence" />}
    {runId && evidence.isError && <InlineError message={evidence.error instanceof Error ? evidence.error.message : 'Raw native evidence is unavailable.'} onRetry={() => void evidence.refetch()} />}
    {bundle && <>
      <div className="timeline-provenance"><span><Radio size={16} /> {bundle.target.release} · QNX {bundle.target.sysname}</span><span>{bundle.target.uname.includes('x86_64') ? 'x86_64' : 'architecture not confirmed'}</span><span>{bundle.runs.length} invocation records</span><span>Measurement clock: monotonic · ns</span></div>
      <Panel className="timeline-panel" title="Recorded event trace" subtitle="No SEND/REPLY thread or IPC states are inferred unless present in the native log." action={<label className="invocation-picker"><span>Variant / scenario</span><select aria-label="Select native invocation" value={invocation ? `${invocation.variant}:${invocation.scenario}:${invocation.repeat}` : ''} onChange={(e) => setInvocationKey(e.target.value)}>{invocations.map((item) => <option key={`${item.variant}:${item.scenario}:${item.repeat}`} value={`${item.variant}:${item.scenario}:${item.repeat}`}>{item.variant} · {item.scenario} · repeat {item.repeat}</option>)}</select></label>}>
        {!events.length && <div className="partial-note"><Info size={15} /> Raw evidence contains no parseable structured events for this invocation.</div>}
        {events.length > 0 && <div className="timeline-event-list" role="list" aria-label="Native event records">{events.map((event, index) => {
          const violation = /violation|incorrect/i.test(event.event) || event.errno !== 0;
          return <article className={`timeline-event ${violation ? 'event-violation' : ''}`} role="listitem" key={`${event.event_id}-${index}`}>
            <div className="timeline-clock"><span>{index === 0 ? 't₀' : `+${((event.ns - timeOrigin) / 1e6).toFixed(3)} ms`}</span><i className={violation ? 'timeline-dot-fault' : ''} /></div>
            <div className="timeline-event-body"><div className="timeline-event-heading"><strong>{event.event.replaceAll('_', ' ')}</strong><Badge tone={event.role === 'client' ? 'neutral' : 'supported'}>{event.role}</Badge>{violation && <Badge tone="danger"><ShieldAlert size={11} /> violation</Badge>}</div><div className="timeline-event-meta"><span>pid <code>{event.pid}</code></span><span>data <code>{event.data}</code></span><span>errno <code>{event.errno}</code></span><span>interface <code>{event.interface}</code></span><span>scenario <code>{event.scenario}</code></span></div><div className="event-correlation"><span>event id</span><code>{event.event_id}</code><CopyButton value={event.event_id} label="Copy id" /></div></div>
            <span className="event-sequence">{String(index + 1).padStart(2, '0')}</span>
          </article>;
        })}</div>}
        <div className="timeline-foot"><Activity size={14} /> Event order is shown by recorded monotonic nanoseconds. Process IDs are included; thread identifiers were not collected in this evidence.</div>
      </Panel>
      <Panel title="Raw evidence facts" subtitle="Fields read from the original native bundle; not derived from source code."><div className="raw-facts-grid"><div><span>Origin</span><code>{bundle.origin}</code></div><div><span>System digest</span><code>{bundle.system_sha256}</code></div><div><span>Interface</span><code>{bundle.interface_id}</code></div><div><span>Repeat plan</span><code>{bundle.repeats} repeats</code></div>{Object.entries(bundle.binary_sha256).map(([name, hash]) => <div key={name}><span>{name} SHA-256</span><code>{hash}</code></div>)}</div>{spec && <p className="field-help">The selected saved system is {spec.system_id}. The evidence digest above identifies the contract version that actually ran.</p>}</Panel>
    </>}
  </div>;
}
