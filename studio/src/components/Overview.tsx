import { ArrowRight, CheckCircle2, CircleAlert, FileCode2, Network, Play, RadioTower, ShieldCheck } from 'lucide-react';
import type { Diagnostic, Project, Readiness, RunSummary, SystemSpec, VerificationReport } from '../types';
import { formatDate } from '../format';
import { Badge, Button, Metric, PageTitle, Panel, StatusPill } from './ui';

export function Overview({ project, spec, readiness, diagnostics, latestRun, latestReport,
  onOpenArchitecture, onOpenContracts, onOpenCompiler, onOpenLab, onLoadExample, onViewRun, exampleBusy, publicDemo = false }: {
  project?: Project; spec?: SystemSpec; readiness?: Readiness; diagnostics: Diagnostic[];
  latestRun?: RunSummary; latestReport?: VerificationReport;
  onOpenArchitecture: () => void; onOpenContracts: () => void; onOpenCompiler: () => void;
  onOpenLab: () => void; onLoadExample: () => void; onViewRun: () => void; exampleBusy: boolean; publicDemo?: boolean;
}) {
  return <div className="workspace-page overview-page">
    <PageTitle eyebrow="ENGINEERING WORKSPACE / OVERVIEW" title="Engineering Studio" description={publicDemo ? 'Explore the preloaded industrial reference and its recorded QNX evidence.' : 'Model supported contracts, run real QNX experiments, and inspect deterministic verification evidence.'} actions={<div className="local-scope"><span className="local-lock">⌑</span> {publicDemo ? 'Public demo · recorded evidence' : 'Local workstation · qnx-lab only'}</div>} />
    {!spec && <div className="welcome-panel"><div className="welcome-content"><div className="eyebrow">FIRST PROJECT</div><h2>Open the verified reference system</h2><p>Start with a four-service industrial control example. It is simulated and will not operate physical equipment.</p><div className="welcome-facts"><Badge tone="supported">Native QNX Msg</Badge><Badge>4 services · 2 interfaces</Badge><Badge tone="warning">Blocking hazards included</Badge></div><Button variant="primary" onClick={onLoadExample} disabled={exampleBusy}><Network size={16} /> {exampleBusy ? 'Loading example…' : 'Load industrial control example'} <ArrowRight size={16} /></Button></div><div className="welcome-art" aria-hidden="true"><div className="welcome-core"><RadioTower size={25} /></div><span className="orbit-node orbit-a" /><span className="orbit-node orbit-b" /><span className="orbit-node orbit-c" /><span className="orbit-node orbit-d" /><span className="orbit-line line-a" /><span className="orbit-line line-b" /><span className="orbit-line line-c" /></div></div>}
    {spec && <>
      <div className="project-overview-bar"><div><div className="eyebrow">CURRENT SYSTEM</div><h2>{spec.system_id.replaceAll('_', ' ')}</h2><span className="project-id">{project?.system_sha256.slice(0, 12) ?? 'Digest unavailable'} · version 2</span></div><div className="readiness-group">{publicDemo ? <><div className="readiness-item"><span className="readiness-dot" /><span>Data source</span><StatusPill status="recorded" /></div><div className="readiness-item"><span>QNX SDK</span><StatusPill status="unavailable" /></div><div className="readiness-item"><span>QNX target</span><StatusPill status="unavailable" /></div></> : <><div className="readiness-item"><span className="readiness-dot online" /><span>Backend</span><StatusPill status="ready" /></div><div className="readiness-item"><span className={`readiness-dot ${readiness?.sdk.status === 'ready' ? 'online' : 'offline'}`} /><span>QNX SDK</span><StatusPill status={readiness?.sdk.status ?? 'checking'} /></div><div className="readiness-item"><span className={`readiness-dot ${readiness?.target.status === 'ready' ? 'online' : 'offline'}`} /><span>qnx-lab</span><StatusPill status={readiness?.target.status ?? 'checking'} /></div></>}</div></div>
      <div className="metrics-grid"><Metric label="Services" value={spec.services.length} note="Declared in version 2 model" /><Metric label="Interfaces" value={spec.interfaces.length} note="Synchronous QNX Msg" /><Metric label="Static hazards" value={diagnostics.filter((d) => d.severity === 'warning').length} note="Require engineering review" tone={diagnostics.some((d) => d.severity === 'warning') ? 'warning' : undefined} /><Metric label="Last native run" value={latestRun ? <StatusPill status={latestRun.status} /> : 'Not run'} note={latestRun ? formatDate(latestRun.created_utc) : 'No execution evidence yet'} /></div>
      <div className="overview-columns">
        <Panel className="workflow-panel" title="Reference workflow" subtitle="Each step uses the saved system specification.">
          <div className="workflow-steps">
            <button onClick={onOpenArchitecture}><span className="step-number">01</span><span><strong>Inspect architecture</strong><small>Review services and blocking relationships</small></span><ArrowRight size={16} /></button>
            <button onClick={onOpenContracts}><span className="step-number">02</span><span><strong>Review contract</strong><small>Timing, response semantics and scenarios</small></span><ArrowRight size={16} /></button>
            <button onClick={onOpenCompiler}><span className="step-number">03</span><span><strong>{publicDemo ? 'Review generated source' : 'Generate and build'}</strong><small>{publicDemo ? 'Inspect the recorded source and verification plan' : 'Inspect real C source and both variants'}</small></span><ArrowRight size={16} /></button>
            <button onClick={onOpenLab}><span className="step-number step-run"><Play size={13} /></span><span><strong>{publicDemo ? 'Inspect recorded QNX run' : 'Execute on QNX'}</strong><small>{publicDemo ? 'Historical evidence · no live target connection' : 'Bounded run on the configured qnx-lab target'}</small></span><ArrowRight size={16} /></button>
          </div>
        </Panel>
        <Panel className="latest-result-panel" title="Latest execution" subtitle="Historical runs are labeled and never presented as live results." action={latestRun && <Button onClick={onViewRun}>Open evidence</Button>}>
          {latestRun ? <div className="latest-run-content"><div className="latest-run-top"><div><span className="run-id-label">RUN ID</span><code>{latestRun.run_id}</code></div><StatusPill status={latestRun.status} /></div><div className="latest-run-meta"><span>{latestRun.interface_id}</span><span>{formatDate(latestRun.created_utc)}</span></div>{latestReport && <div className="latest-result-detail"><div className="latest-result-icon"><CheckCircle2 size={18} /></div><span><strong>{latestReport.scenario_results.length} scenario results</strong><small>{latestReport.evidence_complete ? 'Complete native evidence' : 'Evidence is incomplete'}</small></span><Badge tone="supported">{latestReport.result}</Badge></div>}</div>
            : <div className="latest-empty"><div className="empty-mark"><FileCode2 size={19} /></div><strong>No native result yet</strong><span>Build, execute and verify the selected interface on qnx-lab.</span><Button variant="primary" onClick={onOpenLab}><Play size={14} /> Open Native Lab</Button></div>}
        </Panel>
      </div>
      <Panel className="scope-note" title="Supported execution scope" subtitle="AEGIS RT reports what it measured and verified; static analysis does not prove scheduling behavior.">
        <div className="scope-grid"><div><ShieldCheck size={17} /><div><strong>Supported</strong><span>Sync Msg · u32 echo · freshness · normal & injected incorrect response</span></div></div><div><CircleAlert size={17} /><div><strong>Requires review</strong><span>Critical caller blocking on noncritical sensor and diagnostics services</span></div></div></div>
        <div className="scope-foot">QNX VM measurements are observations, not physical hard real-time guarantees.</div>
      </Panel>
    </>}
  </div>;
}
