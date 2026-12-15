import { Code2, FileJson2, Save, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Diagnostic, SystemSpec } from '../types';
import { Badge, Button, DiagnosticList, PageTitle, Panel } from './ui';

export function ContractStudio({ spec, interfaceId, sourceText, diagnostics, dirty, busy, readOnly = false,
  onSelectInterface, onSourceText, onChange, onSourceDraft, onSave, onValidate }: {
  spec: SystemSpec; interfaceId: string; sourceText: string; diagnostics: Diagnostic[];
  dirty: boolean; busy: boolean; onSelectInterface: (id: string) => void;
  onSourceText: (value: string) => void; onChange: (next: SystemSpec) => void;
  onSourceDraft: (next: SystemSpec) => void;
  onSave: () => void; onValidate: () => void; readOnly?: boolean;
}) {
  const [mode, setMode] = useState<'structured' | 'source'>('structured');
  const selected = spec.interfaces.find((item) => item.id === interfaceId) ?? spec.interfaces[0];
  const services = spec.services;
  const [parseError, setParseError] = useState<string | null>(null);
  const lineCount = useMemo(() => Math.max(1, sourceText.split('\n').length), [sourceText]);
  const edit = (field: keyof typeof selected, value: string) => {
    if (!selected) return;
    const nextInterface = { ...selected, [field]: value };
    onChange({ ...spec, interfaces: spec.interfaces.map((item) => item.id === selected.id ? nextInterface : item),
      dependencies: spec.dependencies.map((dep) => dep.interface_id === selected.id
        ? { caller_service: nextInterface.caller_service, server_service: nextInterface.server_service, interface_id: selected.id } : dep) });
  };
  const editTiming = (field: keyof NonNullable<typeof selected>['timing'], value: number) => {
    if (!selected) return;
    onChange({ ...spec, interfaces: spec.interfaces.map((item) => item.id === selected.id
      ? { ...item, timing: { ...item.timing, [field]: value } } : item) });
  };
  const editSource = (value: string) => {
    onSourceText(value);
    try {
      const parsed = JSON.parse(value) as SystemSpec;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.services) || !Array.isArray(parsed.interfaces)) {
        setParseError('Source must be a versioned system object with services and interfaces.');
        return;
      }
      setParseError(null);
      onSourceDraft(parsed);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : 'Invalid JSON.');
    }
  };
  return <div className="workspace-page">
    <PageTitle eyebrow="SYSTEM MODEL / CONTRACTS" title="Contract studio" description={readOnly ? 'Read-only snapshot of the sanitized demonstration contract.' : 'Configure timing and supported message semantics.'} actions={<><span className="saved-indicator">{readOnly ? 'Read-only snapshot' : dirty ? 'Unsaved draft' : 'Saved version'}</span><Button variant="secondary" disabled={readOnly || !dirty || busy} onClick={onSave}><Save size={15} /> Save version</Button><Button variant="primary" disabled={readOnly || busy} onClick={onValidate}><ShieldCheck size={15} /> Validate & analyze</Button></>} />
    <div className="contract-shell">
      <Panel className="contract-index" title="Interfaces" subtitle={`${spec.interfaces.length} declared`}>
        <div className="interface-list" role="listbox" aria-label="Select communication contract">
          {spec.interfaces.map((item) => <button role="option" aria-selected={item.id === selected?.id} key={item.id} className={`interface-option ${item.id === selected?.id ? 'active' : ''}`} onClick={() => onSelectInterface(item.id)}>
            <span className="interface-option-icon"><Code2 size={15} /></span><span><strong>{item.name}</strong><small>{item.caller_service} → {item.server_service}</small></span><span className="option-dot" />
          </button>)}
        </div>
        <div className="contract-index-foot"><Badge tone="supported">Native subset</Badge><span>QNX Msg · u32 echo</span></div>
      </Panel>
      <div className="contract-workspace">
        <Panel className="contract-detail" title={selected?.id ?? 'No interface selected'} subtitle="Version 2 · immutable message shape for this compiler target" action={<div className="segmented-control" role="tablist" aria-label="Contract editor mode">
          <button role="tab" aria-selected={mode === 'structured'} className={mode === 'structured' ? 'active' : ''} onClick={() => setMode('structured')}><FileJson2 size={14} /> Structured</button>
          <button role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'active' : ''} onClick={() => setMode('source')}><Code2 size={14} /> JSON source</button>
        </div>}>
          {mode === 'structured' && selected && <div className="contract-form-grid">
            <div className="contract-field-span"><div className="form-section-title">Communication</div></div>
            <div className="field-row"><label htmlFor="contract-name">Name</label><input id="contract-name" value={selected.name} readOnly={readOnly} onChange={(e) => edit('name', e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} /></div>
            <div className="field-row"><label htmlFor="contract-transport">Transport</label><div className="locked-input" id="contract-transport">QNX synchronous Msg <Badge tone="supported">Implemented</Badge></div></div>
            <div className="field-row"><label htmlFor="contract-caller">Caller</label><select id="contract-caller" value={selected.caller_service} disabled={readOnly} onChange={(e) => edit('caller_service', e.target.value)}>{services.map((service) => <option key={service.id}>{service.id}</option>)}</select></div>
            <div className="field-row"><label htmlFor="contract-server">Server</label><select id="contract-server" value={selected.server_service} disabled={readOnly} onChange={(e) => edit('server_service', e.target.value)}>{services.map((service) => <option key={service.id}>{service.id}</option>)}</select></div>
            <div className="contract-field-span"><div className="form-section-title">Timing requirements <span>Milliseconds</span></div></div>
            <div className="field-row"><label htmlFor="contract-deadline">Response deadline</label><input id="contract-deadline" type="number" min="1" max="10000" value={selected.timing.response_deadline_ms} disabled={readOnly} onChange={(e) => editTiming('response_deadline_ms', Number(e.target.value))} /></div>
            <div className="field-row"><label htmlFor="contract-blocking">Blocking budget</label><input id="contract-blocking" type="number" min="1" max="10000" value={selected.timing.blocking_budget_ms} disabled={readOnly} onChange={(e) => editTiming('blocking_budget_ms', Number(e.target.value))} /></div>
            <div className="field-row"><label htmlFor="contract-age">Maximum sample age</label><input id="contract-age" type="number" min="1" max="10000" value={selected.timing.max_age_ms} disabled={readOnly} onChange={(e) => editTiming('max_age_ms', Number(e.target.value))} /></div>
            <div className="contract-field-span"><div className="form-section-title">Response semantics</div></div>
            <div className="field-row"><label>Request type</label><div className="locked-input"><code>u32</code></div></div>
            <div className="field-row"><label>Expected response</label><div className="locked-input"><code>u32 echoes request</code></div></div>
            <div className="field-row"><label>Retry policy</label><div className="locked-input"><code>{selected.retry_policy}</code><Badge tone="supported">Supported</Badge></div></div>
            <div className="field-row"><label>Timeout behavior</label><div className="locked-input"><code>{selected.timeout_behavior}</code></div></div>
            <div className="contract-field-span"><div className="form-section-title">Verification scenarios</div></div>
            <div className="scenario-editor contract-field-span">
              <div><span className="scenario-check checked">✓</span><span><strong>normal</strong><small>Expected response and timing limits pass.</small></span><Badge tone="supported">Implemented</Badge></div>
              <div><span className="scenario-check checked">✓</span><span><strong>incorrect_response</strong><small>Native client observes and reports a corrupted response.</small></span><Badge tone="supported">Implemented</Badge></div>
              <p>Both scenarios are emitted for each native implementation. Other scenario names are explicitly unsupported by this runner.</p>
            </div>
          </div>}
          {mode === 'source' && <div className="source-editor-wrap">
            <div className="source-editor-meta"><span><FileJson2 size={14} /> system.json</span><span>JSON · {lineCount} lines</span></div>
            <div className="source-editor">
              <pre className="line-numbers" aria-hidden="true">{Array.from({ length: lineCount }, (_, index) => index + 1).join('\n')}</pre>
              <textarea aria-label="System specification JSON source" readOnly={readOnly} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={sourceText} onChange={(e) => editSource(e.target.value)} />
            </div>
            {parseError && <div className="source-error" role="alert">JSON source: {parseError}</div>}
            <div className="source-editor-foot"><span>Edits remain as a local draft until saved to the backend.</span><Badge tone="neutral">No generated commands</Badge></div>
          </div>}
        </Panel>
        {mode === 'structured' && <Panel className="contract-diagnostics" title="Validation diagnostics" subtitle="Compiler diagnostics are authoritative for whether native operations are enabled.">
          {parseError && <div className="source-error">{parseError}</div>}
          <DiagnosticList diagnostics={diagnostics} />
        </Panel>}
      </div>
    </div>
  </div>;
}
