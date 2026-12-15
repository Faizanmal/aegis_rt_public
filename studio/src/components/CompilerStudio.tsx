import { useQuery } from '@tanstack/react-query';
import { Braces, CircleAlert, Download, FileCode2, FileJson2, Hammer, ShieldCheck, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, downloadBlob } from '../api';
import type { Diagnostic, Manifest, SystemSpec } from '../types';
import { Badge, Button, DiagnosticList, InlineError, Loading, PageTitle, Panel } from './ui';

type FileName = 'system.c' | 'plan.json' | 'build-report.json';
const FILE_ICONS = { 'system.c': FileCode2, 'plan.json': FileJson2, 'build-report.json': Braces };

export function CompilerStudio({ spec, persistedDigest, interfaceId, manifest, initialFile, diagnostics, dirty, canExecute, publicDemo = false,
  onValidate, onAnalyze, onGenerate, onBuild, busy }: {
  spec: SystemSpec; persistedDigest: string | null; interfaceId: string; manifest: Manifest | null; initialFile?: FileName; diagnostics: Diagnostic[];
  dirty: boolean; canExecute: boolean; busy: string | null;
  onValidate: () => void; onAnalyze: () => void; onGenerate: () => void; onBuild: () => void; publicDemo?: boolean;
}) {
  const [activeFile, setActiveFile] = useState<FileName>('system.c');
  useEffect(() => { if (initialFile) setActiveFile(initialFile); }, [initialFile]);
  const hasGenerated = Boolean(manifest && manifest.system_sha256 === persistedDigest);
  const artifact = useQuery({ queryKey: ['artifact', spec.system_id, interfaceId, activeFile],
    queryFn: () => api.artifact(spec.system_id, interfaceId, activeFile), enabled: hasGenerated });
  const buildArtifact = useQuery({ queryKey: ['artifact', spec.system_id, interfaceId, 'build-report.json'],
    queryFn: () => api.artifact(spec.system_id, interfaceId, 'build-report.json'),
    enabled: hasGenerated && activeFile !== 'build-report.json' && !publicDemo });
  const buildReportArtifact = activeFile === 'build-report.json' ? artifact.data : buildArtifact.data;
  const buildReport = safeJson(buildReportArtifact?.content) as { binary_sha256?: Record<string, string> } | null;
  const variants = manifest?.variants ?? ['system_sync', 'system_worker'];
  const binaries = (buildReport?.binary_sha256 ?? {}) as Record<string, string>;
  const sourceLines = useMemo(() => artifact.data?.content?.split('\n') ?? [], [artifact.data?.content]);
  const downloadSource = () => {
    if (artifact.data?.content) downloadBlob(new Blob([artifact.data.content], { type: 'text/plain' }), `${spec.system_id}-${interfaceId}-${activeFile}`);
  };
  return <div className="workspace-page">
    <PageTitle eyebrow="TOOLCHAIN / COMPILER" title="Compiler studio" description={publicDemo ? 'Browse the genuine generated QNX source and verification plan from the published sanitized evidence.' : 'Generate inspectable native artifacts from the saved system specification and trace them to a contract digest.'} actions={publicDemo ? <Badge tone="neutral">RECORDED ARTIFACTS</Badge> : <>
      <Button onClick={onValidate} disabled={Boolean(busy)}><ShieldCheck size={15} /> Validate</Button>
      <Button onClick={onAnalyze} disabled={Boolean(busy)}><Braces size={15} /> Analyze</Button>
      <Button variant="secondary" onClick={onGenerate} disabled={Boolean(busy) || !canExecute}><WandSparkles size={15} /> Generate</Button>
      <Button variant="primary" onClick={onBuild} disabled={Boolean(busy) || !canExecute || !hasGenerated}><Hammer size={15} /> Build variants</Button>
    </>} />
    {publicDemo && <div className="connection-banner" role="status">Generated source hash matches the sanitized native-run record. Building binaries requires a locally configured QNX SDK.</div>}
    {dirty && <div className="callout callout-warning"><CircleAlert size={17} /> Save or validate the current draft first. Generation uses a persisted contract version.</div>}
    {!dirty && diagnostics.some((item) => item.severity === 'error') && <div className="callout callout-danger"><CircleAlert size={17} /> Native source generation is disabled while the contract has errors.</div>}
    <div className="compiler-metadata">
      <div><span className="metadata-label">System</span><strong>{spec.system_id}</strong></div>
      <div><span className="metadata-label">Interface</span><strong>{interfaceId}</strong></div>
      <div><span className="metadata-label">Source digest</span><code>{manifest?.system_sha256 ?? 'Validate to resolve digest'}</code></div>
      <div><span className="metadata-label">Target compiler</span><strong>QNX qcc · x86_64</strong></div>
    </div>
    <div className="compiler-grid">
      <Panel className="artifact-tree" title="Generated artifacts" subtitle={hasGenerated ? 'Deterministic · contract-linked' : 'Generate from a saved valid contract'}>
        <div className="artifact-group-label">SOURCE & MANIFEST</div>
        {(['system.c', 'plan.json', ...(!publicDemo ? ['build-report.json' as const] : [])] as FileName[]).map((file) => {
          const Icon = FILE_ICONS[file];
          return <button key={file} className={`artifact-file ${activeFile === file ? 'active' : ''}`} disabled={!hasGenerated || (file === 'build-report.json' && !binaries.system_sync)} onClick={() => setActiveFile(file)}>
            <Icon size={15} /><span>{file}</span><span className="file-state">{activeFile === file && artifact.isLoading ? 'Loading' : file === 'build-report.json' && !binaries.system_sync ? 'Not built' : 'Inspect'}</span>
          </button>;
        })}
        <div className="artifact-group-label variant-label">IMPLEMENTATIONS</div>
        {variants.map((variant) => <div className="variant-artifact" key={variant}><div><span className="variant-square" /><strong>{variant}</strong></div><code>{binaries[variant] ?? 'Build to produce SHA-256'}</code></div>)}
        {manifest && <div className="manifest-summary"><div className="artifact-group-label">VERIFICATION PLAN</div><div className="manifest-pills">{manifest.scenarios.map((scenario) => <Badge key={scenario} tone={scenario === 'incorrect_response' ? 'warning' : 'neutral'}>{scenario}</Badge>)}</div><p>{manifest.timing_ns.response_deadline / 1e6} ms response deadline · {manifest.variants.length} implementations</p></div>}
      </Panel>
      <Panel className="source-viewer-panel" title={activeFile} subtitle={artifact.data ? `SHA-256 ${artifact.data.sha256}` : hasGenerated ? 'Artifact content from the engineering core' : 'No generated output yet'} action={<Button disabled={!artifact.data} onClick={downloadSource}><Download size={14} /> Download</Button>}>
        {artifact.isLoading && <Loading label="Reading generated artifact" />}
        {artifact.isError && <InlineError message={artifact.error instanceof Error ? artifact.error.message : 'Generated file is unavailable.'} onRetry={() => void artifact.refetch()} />}
        {!hasGenerated && <div className="source-empty"><FileCode2 size={30} /><h3>Nothing generated</h3><p>Validate the saved contract and select Generate to create native source and its test manifest.</p><Button variant="primary" onClick={onGenerate} disabled={!canExecute || Boolean(busy)}><WandSparkles size={15} /> Generate source</Button></div>}
        {artifact.data && <div className="code-viewer" role="region" aria-label={`${activeFile} generated content`}>
          <div className="code-gutter" aria-hidden="true">{sourceLines.map((_, index) => <span key={index}>{index + 1}</span>)}</div>
          <pre><code>{sourceLines.map((line, index) => <span className="code-line" key={index}>{line || ' '}{'\n'}</span>)}</code></pre>
        </div>}
      </Panel>
    </div>
    <Panel className="compiler-diagnostics" title="Compiler diagnostics" subtitle="Source locations and architecture warnings from the contract compiler.">
      <DiagnosticList diagnostics={diagnostics} />
    </Panel>
  </div>;
}

function safeJson(value?: string) { if (!value) return null; try { return JSON.parse(value) as Record<string, unknown>; } catch { return null; } }
