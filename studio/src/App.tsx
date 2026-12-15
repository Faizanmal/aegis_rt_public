import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Archive, ArrowRight, BarChart3, Braces, ChevronDown, CircleAlert, Code2, Command, Database, FileJson2, Gauge, HelpCircle, Keyboard, Menu, Moon, Network, Plus, Radio, ShieldCheck, Sun, TerminalSquare, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiClientError, isPublicDemoMode, newRequestKey } from './api';
import { CompilerStudio } from './components/CompilerStudio';
import { ContractStudio } from './components/ContractStudio';
import { CounterexampleStudio } from './components/CounterexampleStudio';
import { DesignExplorer } from './components/DesignExplorer';
import { EvidenceTimeline } from './components/EvidenceTimeline';
import { EvidenceStudio } from './components/EvidenceStudio';
import { EngineeringIntelligence } from './components/EngineeringIntelligence';
import { NativeExecutionLab } from './components/NativeExecutionLab';
import { Overview } from './components/Overview';
import { VerificationStudio } from './components/VerificationStudio';
import { currentWarnings, jsonDraft, slug } from './format';
import type { Diagnostic, Manifest, SystemSpec } from './types';
import { Badge, Button, InlineError, Loading, StatusPill } from './components/ui';

const ArchitectureStudio = lazy(() => import('./components/ArchitectureStudio').then((module) => ({ default: module.ArchitectureStudio })));

type Workspace = 'overview' | 'architecture' | 'contracts' | 'compiler' | 'native' | 'verification' | 'timeline' | 'explorer' | 'counterexample' | 'evidence' | 'intelligence';
const NAV: { id: Workspace; label: string; group: 'DESIGN' | 'NATIVE WORKFLOW' | 'EVIDENCE'; icon: typeof Gauge }[] = [
  { id: 'overview', label: 'Overview', group: 'DESIGN', icon: Gauge },
  { id: 'architecture', label: 'Architecture', group: 'DESIGN', icon: Network },
  { id: 'contracts', label: 'Contracts', group: 'DESIGN', icon: FileJson2 },
  { id: 'compiler', label: 'Compiler', group: 'NATIVE WORKFLOW', icon: Code2 },
  { id: 'native', label: 'Native Lab', group: 'NATIVE WORKFLOW', icon: TerminalSquare },
  { id: 'verification', label: 'Verification', group: 'EVIDENCE', icon: ShieldCheck },
  { id: 'timeline', label: 'Event timeline', group: 'EVIDENCE', icon: Activity },
  { id: 'explorer', label: 'Design explorer', group: 'EVIDENCE', icon: Braces },
  { id: 'counterexample', label: 'Counterexample', group: 'EVIDENCE', icon: CircleAlert },
  { id: 'evidence', label: 'Evidence', group: 'EVIDENCE', icon: Archive },
  { id: 'intelligence', label: 'Intelligence', group: 'EVIDENCE', icon: BarChart3 },
];

function workspaceFromHash(): Workspace {
  const value = window.location.hash.slice(2) as Workspace;
  return NAV.some((item) => item.id === value) ? value : 'overview';
}

function diagnosticsFromError(error: unknown): Diagnostic[] {
  if (!(error instanceof ApiClientError)) return [];
  const details = error.details;
  if (details && typeof details === 'object' && 'diagnostics' in details && Array.isArray((details as { diagnostics: unknown }).diagnostics)) {
    return (details as { diagnostics: Diagnostic[] }).diagnostics;
  }
  if (Array.isArray(details)) return details.filter((item): item is Diagnostic => Boolean(item && typeof item === 'object' && 'code' in item));
  return [];
}

export function App() {
  const queryClient = useQueryClient();
  const [workspace, setWorkspace] = useState<Workspace>(workspaceFromHash);
  const [selectedSystem, setSelectedSystem] = useState(() => isPublicDemoMode ? 'industrial_demo' : localStorage.getItem('aegis:selected-system') ?? '');
  const [versionDigest, setVersionDigest] = useState<string | null>(null);
  const [selectedInterface, setSelectedInterface] = useState(() => localStorage.getItem('aegis:selected-interface') ?? 'control_sensor_sample');
  const [activeRunId, setActiveRunId] = useState(() => isPublicDemoMode ? '68a2c691cc92479fa62f827c055c8d79' : localStorage.getItem('aegis:active-run') ?? '');
  const [draft, setDraft] = useState<SystemSpec | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [serverDiagnostics, setServerDiagnostics] = useState<Diagnostic[]>([]);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [manifestInterface, setManifestInterface] = useState('');
  const [artifactFocus, setArtifactFocus] = useState<'system.c' | 'plan.json' | 'build-report.json'>('system.c');
  const [intelligenceInitialTab, setIntelligenceInitialTab] = useState<'Impact' | 'Recommendation' | 'Regression' | 'Traceability' | 'Exploration'>('Impact');
  const [intelligenceInitialRun, setIntelligenceInitialRun] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [repeats, setRepeats] = useState(1);
  const [selectedScenarios, setSelectedScenarios] = useState<string[]>([]);
  const [selectedVariants, setSelectedVariants] = useState<string[]>(['system_sync', 'system_worker']);
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('aegis:sidebar-collapsed') === 'true');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('aegis:theme') === 'light' ? 'light' : 'dark');
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandSearch, setCommandSearch] = useState('');
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [sourceParseIssue, setSourceParseIssue] = useState<string | null>(null);
  const [isHistoricalVersion, setHistoricalVersion] = useState(false);

  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: api.projects, refetchInterval: 20_000 });
  const projects = projectsQuery.data?.projects ?? [];
  const currentProject = projects.find((project) => project.system_id === selectedSystem);
  const projectDigest = currentProject?.system_sha256 ?? null;
  useEffect(() => {
    if (projectsQuery.isLoading) return;
    if (selectedSystem && projects.some((project) => project.system_id === selectedSystem)) return;
    setSelectedSystem(projects[0]?.system_id ?? '');
    setVersionDigest(null);
  // Keep the user's selection when available; otherwise open the most recently saved project.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectsQuery.isLoading, projects.map((project) => project.system_id).join('|')]);
  const versionsQuery = useQuery({ queryKey: ['versions', selectedSystem], queryFn: () => api.versions(selectedSystem), enabled: Boolean(selectedSystem) });
  const loadedDigest = versionDigest ?? projectDigest;
  const specQuery = useQuery({
    queryKey: ['specification', selectedSystem, loadedDigest],
    queryFn: () => versionDigest ? api.specificationVersion(selectedSystem, versionDigest) : api.specification(selectedSystem),
    enabled: Boolean(selectedSystem),
  });
  const savedSpec = specQuery.data?.system;
  const savedDigest = specQuery.data?.system_sha256 ?? null;

  const draftStorageKey = savedSpec && savedDigest ? `aegis:draft:${savedSpec.system_id}:${savedDigest}:source` : '';
  useEffect(() => {
    if (!specsEqualKeyed(savedSpec, savedDigest)) return;
    const source = draftStorageKey ? localStorage.getItem(draftStorageKey) : null;
    if (source !== null) {
      setSourceText(source);
      try { const parsed = JSON.parse(source) as SystemSpec; setDraft(parsed); setSourceParseIssue(null); }
      catch (error) { setDraft(savedSpec); setSourceParseIssue(error instanceof Error ? error.message : 'Invalid JSON.'); }
    } else {
      setDraft(savedSpec);
      setSourceText(jsonDraft(savedSpec));
      setSourceParseIssue(null);
    }
    setServerDiagnostics(specQuery.data?.diagnostics ?? []);
    setHistoricalVersion(Boolean(projectDigest && savedDigest !== projectDigest));
    setSelectedInterface((previous) => savedSpec.interfaces.some((item) => item.id === previous) ? previous : savedSpec.interfaces[0]?.id ?? '');
    setManifest(null); setManifestInterface('');
  // Hydrate once per immutable version. Draft edits do not replace query data.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSystem, savedDigest]);
  useEffect(() => {
    if (!isPublicDemoMode || !savedSpec || !savedDigest) return;
    let cancelled = false;
    void api.generate(savedSpec.system_id, savedSpec.interfaces[0]?.id ?? '').then((result) => {
      if (!cancelled) { setManifest(result.manifest); setManifestInterface(savedSpec.interfaces[0]?.id ?? ''); }
    }).catch(() => { if (!cancelled) { setManifest(null); setManifestInterface(''); } });
    return () => { cancelled = true; };
  }, [savedSpec?.system_id, savedDigest]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('aegis:theme', theme);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem('aegis:sidebar-collapsed', String(isSidebarCollapsed));
  }, [isSidebarCollapsed]);
  useEffect(() => {
    if (selectedSystem) localStorage.setItem('aegis:selected-system', selectedSystem);
    else localStorage.removeItem('aegis:selected-system');
  }, [selectedSystem]);
  useEffect(() => { if (selectedInterface) localStorage.setItem('aegis:selected-interface', selectedInterface); }, [selectedInterface]);
  useEffect(() => { if (activeRunId) localStorage.setItem('aegis:active-run', activeRunId); else localStorage.removeItem('aegis:active-run'); }, [activeRunId]);
  useEffect(() => {
    const handleHash = () => setWorkspace(workspaceFromHash());
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen(true); }
      if (event.key === 'Escape') { setCommandOpen(false); setCreateDialogOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const readinessQuery = useQuery({ queryKey: ['readiness'], queryFn: api.readiness, retry: false, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const readiness = readinessQuery.data;
  const runQuery = useQuery({ queryKey: ['run', activeRunId], queryFn: () => api.run(activeRunId), enabled: Boolean(activeRunId),
    refetchInterval: (query) => ['PENDING', 'RUNNING'].includes(query.state.data?.status ?? '') ? 1_500 : false, refetchOnWindowFocus: true });
  const activeRun = runQuery.data;
  useEffect(() => {
    if (activeRun && !['PENDING', 'RUNNING'].includes(activeRun.status)) {
      void queryClient.invalidateQueries({ queryKey: ['runs', activeRun.system_id] });
      void queryClient.invalidateQueries({ queryKey: ['logs', activeRun.run_id] });
    }
  }, [activeRun?.run_id, activeRun?.status, activeRun?.system_id, queryClient]);
  const logsQuery = useQuery({ queryKey: ['logs', activeRunId], queryFn: () => api.logs(activeRunId), enabled: Boolean(activeRunId),
    refetchInterval: () => ['PENDING', 'RUNNING'].includes(activeRun?.status ?? '') ? 1_500 : false });
  const historyQuery = useQuery({ queryKey: ['runs', selectedSystem], queryFn: () => api.history(selectedSystem, 50), enabled: Boolean(selectedSystem), refetchInterval: 20_000 });
  const selectedRun = activeRun ? { ...activeRun, has_counterexample: Boolean(activeRun.has_counterexample) } : historyQuery.data?.runs.find((run) => run.run_id === activeRunId);
  const persistedSpec = draft ?? savedSpec ?? null;
  const availableScenarios = persistedSpec?.interfaces.find((item) => item.id === selectedInterface)?.verification ?? [];
  useEffect(() => {
    if (availableScenarios.length) setSelectedScenarios(availableScenarios);
  }, [persistedSpec?.system_id, selectedInterface, availableScenarios.join('|')]);
  const parsedSource = useMemo(() => {
    try { return { value: JSON.parse(sourceText) as SystemSpec, error: null as string | null }; }
    catch (error) { return { value: null, error: error instanceof Error ? error.message : 'Invalid JSON.' }; }
  }, [sourceText]);
  const dirty = Boolean(savedSpec && (sourceText.trim() !== jsonDraft(savedSpec).trim() || isHistoricalVersion));
  const diagnostics = sourceParseIssue || parsedSource.error
    ? [...currentWarnings(persistedSpec), { code: 'invalid_source_json', severity: 'error' as const, location: '$', message: `Invalid JSON source: ${sourceParseIssue ?? parsedSource.error}` }]
    : dirty ? currentWarnings(persistedSpec) : (serverDiagnostics.length ? serverDiagnostics : currentWarnings(persistedSpec));
  const hasCompilerErrors = diagnostics.some((item) => item.severity === 'error');
  const canExecute = Boolean(persistedSpec && savedSpec && !dirty && !hasCompilerErrors && savedDigest === projectDigest);
  const currentProjectRuns = historyQuery.data?.runs ?? [];
  const latestRun = currentProjectRuns[0];

  const setWorkspaceTo = (next: Workspace) => { window.location.hash = `/${next}`; setWorkspace(next); setCommandOpen(false); };
  const saveDraftState = useCallback((next: SystemSpec, updateSource = true) => {
    setDraft(next); setSourceParseIssue(null);
    if (updateSource) setSourceText(jsonDraft(next));
    if (draftStorageKey && updateSource) localStorage.setItem(draftStorageKey, jsonDraft(next));
    if (draftStorageKey && !updateSource) localStorage.setItem(draftStorageKey, sourceText);
  }, [draftStorageKey, sourceText]);
  const onSourceInput = (value: string) => {
    setSourceText(value); setSourceParseIssue(null);
    if (draftStorageKey) localStorage.setItem(draftStorageKey, value);
    try {
      const candidate = JSON.parse(value) as SystemSpec;
      if (candidate && Array.isArray(candidate.services) && Array.isArray(candidate.interfaces)) setDraft(candidate);
    } catch { /* Preserve the user's invalid draft text for repair. */ }
  };
  const commitSpec = async (validateAfter = false) => {
    if (!parsedSource.value) { setSourceParseIssue(parsedSource.error ?? 'Invalid JSON.'); setNotice({ tone: 'error', text: 'Fix JSON source errors before saving the specification.' }); return; }
    setBusy(validateAfter ? 'Validating contract' : 'Saving contract');
    try {
      const saved = await api.saveSpecification(parsedSource.value);
      const selectedId = saved.system_id;
      setSelectedSystem(selectedId); setVersionDigest(saved.system_sha256); setHistoricalVersion(false);
      setServerDiagnostics(saved.diagnostics);
      if (validateAfter) {
        await api.validate(selectedId);
        const analysis = await api.analyze(selectedId);
        setServerDiagnostics(analysis.diagnostics);
        setNotice({ tone: 'success', text: `Contract version ${saved.system_sha256.slice(0, 12)} validated and analyzed by the engineering core.` });
      } else setNotice({ tone: 'success', text: `Saved contract version ${saved.system_sha256.slice(0, 12)}.` });
      if (draftStorageKey) localStorage.removeItem(draftStorageKey);
      setSourceText(jsonDraft(parsedSource.value)); setDraft(parsedSource.value); setSourceParseIssue(null);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['specification', selectedId] }),
        queryClient.invalidateQueries({ queryKey: ['versions', selectedId] })]);
    } catch (error) {
      const received = diagnosticsFromError(error);
      setServerDiagnostics(received.length ? received : []);
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Contract save failed.' });
    } finally { setBusy(null); }
  };
  const validateDraft = () => void commitSpec(true);

  const refreshProject = async (id = selectedSystem) => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['projects'] }),
      queryClient.invalidateQueries({ queryKey: ['specification', id] }),
      queryClient.invalidateQueries({ queryKey: ['versions', id] })]);
  };
  const loadExample = async () => {
    setBusy('Loading example');
    try {
      const loaded = await api.loadExample();
      setSelectedSystem(loaded.system_id); setVersionDigest(loaded.system_sha256);
      setNotice({ tone: 'success', text: 'Industrial control reference loaded from the backend and saved as a project.' });
      await refreshProject(loaded.system_id);
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load the reference system.' }); }
    finally { setBusy(null); }
  };
  const createProject = async () => {
    if (!persistedSpec) return;
    const id = slug(newSystemName);
    if (id.length < 2 || projects.some((project) => project.system_id === id)) { setNotice({ tone: 'error', text: 'Choose a unique system ID using letters, numbers and underscores.' }); return; }
    const next = { ...persistedSpec, system_id: id };
    setBusy('Creating project');
    try {
      const result = await api.saveSpecification(next);
      setSelectedSystem(result.system_id); setVersionDigest(result.system_sha256); setHistoricalVersion(false);
      setDraft(next); setSourceText(jsonDraft(next)); setCreateDialogOpen(false); setNewSystemName('');
      setNotice({ tone: 'success', text: `Created project ${id} as a new contract version.` });
      await refreshProject(id);
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Project creation failed.' }); }
    finally { setBusy(null); }
  };
  const changeProject = (id: string) => { setSelectedSystem(id); setVersionDigest(null); setDraft(null); setSourceText(''); setManifest(null); setServerDiagnostics([]); };
  const changeVersion = (digest: string) => {
    setVersionDigest(digest === projectDigest ? null : digest); setDraft(null); setSourceText('');
    setManifest(null); setServerDiagnostics([]);
  };

  const generateSource = async () => {
    if (!persistedSpec || !canExecute) return;
    setBusy('Generating native source');
    try {
      const result = await api.generate(persistedSpec.system_id, selectedInterface);
      setManifest(result.manifest); setManifestInterface(selectedInterface); setServerDiagnostics(result.warnings);
      setNotice({ tone: 'success', text: `Generated source and verification manifest from ${result.manifest.system_sha256.slice(0, 12)}.` });
      await queryClient.invalidateQueries({ queryKey: ['artifact', persistedSpec.system_id, selectedInterface] });
    } catch (error) {
      const received = diagnosticsFromError(error); if (received.length) setServerDiagnostics(received);
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Code generation failed.' });
    } finally { setBusy(null); }
  };
  const buildNative = async () => {
    if (!persistedSpec || !canExecute) return;
    setBusy('Building QNX variants');
    try {
      const result = await api.build(persistedSpec.system_id, selectedInterface);
      if (result.result !== 'PASS') throw new Error('QNX cross-build did not pass.');
      setNotice({ tone: 'success', text: `Both QNX x86_64 variants built. SHA-256 values are now available in Compiler Studio.` });
      await queryClient.invalidateQueries({ queryKey: ['artifact', persistedSpec.system_id, selectedInterface] });
      await queryClient.invalidateQueries({ queryKey: ['artifact', persistedSpec.system_id, selectedInterface, 'build-report.json'] });
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'QNX build failed.' }); }
    finally { setBusy(null); }
  };
  const executeNative = async () => {
    if (!persistedSpec || !canExecute || !readiness || readiness.sdk.status !== 'ready' || readiness.target.status !== 'ready') return;
    setBusy('Submitting native run');
    const keyName = `aegis:pending-run:${savedDigest}:${selectedInterface}:${repeats}:${selectedScenarios.join('-')}:${selectedVariants.join('-')}`;
    const key = localStorage.getItem(keyName) ?? newRequestKey();
    localStorage.setItem(keyName, key);
    try {
      const result = await api.submitRun(persistedSpec.system_id, selectedInterface, repeats, key, selectedScenarios, selectedVariants);
      localStorage.removeItem(keyName); setActiveRunId(result.run_id); setWorkspaceTo('native');
      const variantText = selectedVariants.length === 2 ? 'both implementations' : `${selectedVariants[0]} only`;
      const scenarioText = selectedScenarios.join(' and ');
      setNotice({ tone: 'success', text: `Native run ${result.run_id} submitted: ${variantText}, scenarios ${scenarioText}.` });
      await queryClient.invalidateQueries({ queryKey: ['runs', persistedSpec.system_id] });
      await queryClient.invalidateQueries({ queryKey: ['run', result.run_id] });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Run request failed.' });
    } finally { setBusy(null); }
  };
  const cancelActive = async () => {
    if (!activeRunId) return;
    try {
      const result = await api.cancel(activeRunId);
      setNotice(result.result === 'CANCELLED' ? { tone: 'info', text: 'Queued run cancelled before target access.' }
        : { tone: 'info', text: result.detail ?? 'The active native process cannot be cancelled; it will finish within its bounded timeout.' });
      await queryClient.invalidateQueries({ queryKey: ['run', activeRunId] });
      await queryClient.invalidateQueries({ queryKey: ['runs', selectedSystem] });
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Cancellation request failed.' }); }
  };
  const openRun = (id: string, destination: Workspace = 'verification') => { setActiveRunId(id); setWorkspaceTo(destination); };
  const openVersion = async (digest: string) => changeVersion(digest);
  const restoreVersion = () => void commitSpec(false);

  const activeRunVerification = activeRun?.verification as import('./types').VerificationReport | undefined;
  const activeRunForViews = selectedRun;
  const generatedForCurrent = manifest && manifestInterface === selectedInterface ? manifest : null;
  const child = persistedSpec && savedSpec ? (
    <Suspense fallback={<Loading label="Opening architecture graph" />}>
      {workspace === 'architecture' ? <ArchitectureStudio spec={persistedSpec} selectedInterface={selectedInterface} onSelectInterface={setSelectedInterface} onChange={(next) => saveDraftState(next)} onSave={() => void commitSpec()} dirty={dirty} busy={Boolean(busy)} publicDemo={isPublicDemoMode} />
      : workspace === 'contracts' ? <ContractStudio spec={persistedSpec} interfaceId={selectedInterface} sourceText={sourceText} diagnostics={diagnostics} dirty={dirty} busy={Boolean(busy)} onSelectInterface={setSelectedInterface} onSourceText={onSourceInput} onSourceDraft={setDraft} onChange={(next) => saveDraftState(next)} onSave={() => void commitSpec()} onValidate={validateDraft} readOnly={isPublicDemoMode} />
: workspace === 'compiler' ? <CompilerStudio spec={persistedSpec} persistedDigest={savedDigest} interfaceId={selectedInterface} manifest={generatedForCurrent} initialFile={artifactFocus} diagnostics={diagnostics} dirty={dirty || isHistoricalVersion} canExecute={canExecute} publicDemo={isPublicDemoMode} onValidate={validateDraft} onAnalyze={validateDraft} onGenerate={generateSource} onBuild={buildNative} busy={busy} />
: workspace === 'native' ? <NativeExecutionLab spec={persistedSpec} interfaceId={selectedInterface} scenarios={selectedScenarios} onScenarios={setSelectedScenarios} variants={selectedVariants} onVariants={setSelectedVariants} activeRunId={activeRunId || undefined} activeRun={activeRun} logs={logsQuery.data} diagnostics={diagnostics} dirty={dirty || isHistoricalVersion} canExecute={canExecute} readiness={readiness} busy={busy ?? ''} repeats={repeats} onRepeats={setRepeats} onInterface={(id) => { setSelectedInterface(id); const targetInterface = persistedSpec.interfaces.find((item) => item.id === id); if (targetInterface) setSelectedScenarios(targetInterface.verification); }} onBuild={buildNative} onRun={executeNative} onSetActiveRun={(id) => openRun(id, 'verification')} onCancel={cancelActive} onRefreshReadiness={() => void readinessQuery.refetch()} publicDemo={isPublicDemoMode} />
: workspace === 'verification' ? <VerificationStudio run={activeRunForViews} report={activeRunVerification} evidence={undefined} spec={persistedSpec} onOpenTimeline={() => setWorkspaceTo('timeline')} onOpenCounterexample={() => setWorkspaceTo('counterexample')} publicDemo={isPublicDemoMode} />
              : workspace === 'timeline' ? <EvidenceTimeline runId={activeRunId || undefined} spec={persistedSpec} />
                : workspace === 'explorer' ? <DesignExplorer run={activeRunForViews} report={activeRunVerification} evidence={undefined} onOpenTimeline={() => setWorkspaceTo('timeline')} />
: workspace === 'counterexample' ? <CounterexampleStudio run={activeRunForViews} onReproduce={(id) => setActiveRunId(id)} canReproduce={readiness?.target.status === 'ready' && readiness.sdk.status === 'ready'} busy={Boolean(busy)} publicDemo={isPublicDemoMode} />
: workspace === 'evidence' ? <EvidenceStudio systemId={selectedSystem} activeRunId={activeRunId || undefined} activeRun={activeRunForViews} spec={persistedSpec} report={activeRunVerification} onSelectRun={(id) => setActiveRunId(id)} onOpenTimeline={() => setWorkspaceTo('timeline')} onOpenCounterexample={() => setWorkspaceTo('counterexample')} publicDemo={isPublicDemoMode} />
                      : workspace === 'intelligence' ? <EngineeringIntelligence systemId={selectedSystem} digest={savedDigest ?? ''} interfaceId={selectedInterface} runs={currentProjectRuns} initialTab={intelligenceInitialTab} initialRunId={intelligenceInitialRun} publicDemo={isPublicDemoMode}
                        onOpenContract={(digest) => { void changeVersion(digest); setWorkspaceTo('contracts'); }}
                        onOpenArtifact={(name) => { setArtifactFocus(name as typeof artifactFocus); setWorkspaceTo('compiler'); void generateSource(); }}
                        onOpenScenario={(scenario, runId) => { if (runId) openRun(runId, 'verification'); else { setSelectedScenarios([scenario]); setWorkspaceTo('native'); } }}
                        onOpenRun={(id, destination = 'verification') => openRun(id, destination)}
                        onOpenRecommendation={(id) => { setIntelligenceInitialTab('Recommendation'); setIntelligenceInitialRun(id); }} />
                      : <Overview project={currentProject} spec={persistedSpec} readiness={readiness} diagnostics={diagnostics} latestRun={latestRun} latestReport={activeRunVerification} onOpenArchitecture={() => setWorkspaceTo('architecture')} onOpenContracts={() => setWorkspaceTo('contracts')} onOpenCompiler={() => setWorkspaceTo('compiler')} onOpenLab={() => setWorkspaceTo('native')} onLoadExample={loadExample} onViewRun={() => openRun(latestRun?.run_id ?? '', 'evidence')} exampleBusy={busy === 'Loading example'} publicDemo={isPublicDemoMode} />}
    </Suspense>
  ) : <div className="first-load"><Loading label={projectsQuery.isLoading ? 'Connecting to local engineering core' : 'Loading project specification'} />
    {projectsQuery.isError && <InlineError message={projectsQuery.error instanceof Error ? projectsQuery.error.message : 'Backend disconnected.'} onRetry={() => void projectsQuery.refetch()} />}
    {!projectsQuery.isLoading && projects.length > 0 && <div className="first-load-actions"><span>Choose a project from the header, or</span><Button variant="primary" onClick={() => changeProject(projects[0].system_id)}>Open {projects[0].system_id}</Button></div>}
    {!projectsQuery.isLoading && projects.length === 0 && <div className="first-load-actions"><span>Start with the verified reference project.</span><Button variant="primary" onClick={() => void loadExample()} disabled={Boolean(busy)}><Plus size={15} /> Load industrial control example</Button></div>}
  </div>;

  const navFiltered = NAV.filter((item) => `${item.label} ${item.group}`.toLowerCase().includes(commandSearch.toLowerCase()));
  return <div className={`app-shell ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="brand-lockup"><div className="brand-mark"><Radio size={18} /></div><div className="brand-name"><strong>AEGIS<span>RT</span></strong><small>ENGINEERING STUDIO</small></div><button className="sidebar-collapse" aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setSidebarCollapsed((value) => !value)}><Menu size={17} /></button></div>
      <div className="sidebar-system"><span className="sidebar-system-label">ACTIVE SYSTEM</span><strong title={persistedSpec?.system_id}>{persistedSpec?.system_id ?? 'No project open'}</strong><small>{persistedSpec ? `${persistedSpec.interfaces.length} native contracts` : 'Local workspace'}</small></div>
      {(['DESIGN', 'NATIVE WORKFLOW', 'EVIDENCE'] as const).map((group) => <div className="nav-group" key={group}><span className="nav-group-label">{group}</span>{NAV.filter((item) => item.group === group).map(({ id, label, icon: Icon }) => <button className={`nav-item ${workspace === id ? 'active' : ''}`} key={id} onClick={() => setWorkspaceTo(id)} aria-current={workspace === id ? 'page' : undefined} title={isSidebarCollapsed ? label : undefined}><Icon size={16} /><span>{label}</span>{id === 'native' && activeRun && ['PENDING', 'RUNNING'].includes(activeRun.status) && <span className="nav-live-dot" />}</button>)}</div>)}
      <div className="sidebar-bottom"><div className="local-workspace-chip"><span className="local-dot" /><span>{isPublicDemoMode ? 'PUBLIC DEMO' : 'LOCAL WORKSPACE'}</span><Badge tone="neutral">{isPublicDemoMode ? 'STATIC DATA' : '127.0.0.1'}</Badge></div><button className="nav-item help-nav" onClick={() => setCommandOpen(true)}><HelpCircle size={16} /><span>Command navigation</span><kbd>Ctrl K</kbd></button></div>
    </aside>
    <main className="main-column">
      <header className="topbar">
      <div className="topbar-project"><div className="topbar-label">PROJECT</div><label className="project-select-wrap"><Database size={15} /><select aria-label="Select project" value={selectedSystem} onChange={(event) => changeProject(event.target.value)}><option value="">Select a project</option>{projects.map((project) => <option key={project.system_id} value={project.system_id}>{project.system_id}</option>)}</select><ChevronDown size={14} /></label><button className="topbar-add" onClick={() => setCreateDialogOpen(true)} disabled={!persistedSpec || isPublicDemoMode} title="Duplicate current system as a new project"><Plus size={15} /><span>New</span></button></div>
        <div className="topbar-version"><span className="topbar-label">CONTRACT VERSION</span><select aria-label="Select contract version" disabled={!selectedSystem || !versionsQuery.data?.versions.length} value={loadedDigest ?? ''} onChange={(event) => openVersion(event.target.value)}>{versionsQuery.data?.versions.map((version) => <option value={version.system_sha256} key={version.system_sha256}>{version.system_sha256 === projectDigest ? 'Current · ' : ''}{version.system_sha256.slice(0, 12)}</option>)}</select>{isHistoricalVersion && <button className="restore-version" onClick={restoreVersion} disabled={Boolean(busy)}>Restore as current</button>}</div>
      <div className="topbar-right"><div className="topbar-readiness" title="Target status is checked against qnx-lab"><span className={`readiness-dot ${readiness?.target.status === 'ready' ? 'online' : 'offline'}`} /><span>QNX target</span><StatusPill status={readiness?.target.status ?? (readinessQuery.isLoading ? 'checking' : 'unavailable')} /></div>{activeRun && <button className="active-run-chip" onClick={() => setWorkspaceTo('native')}><span className={`readiness-dot ${['PENDING', 'RUNNING'].includes(activeRun.status) ? 'online' : ''}`} /><span>{isPublicDemoMode ? `Recorded run ${activeRun.status.toLowerCase()}` : activeRun.status === 'RUNNING' ? 'Native run active' : `Run ${activeRun.status.toLowerCase()}`}</span></button>}<button className="icon-button theme-toggle" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button></div>
      </header>
      {isPublicDemoMode && <div className="connection-banner" role="status"><CircleAlert size={15} /> PUBLIC INTERACTIVE DEMO · Explore genuine recorded QNX 8.0 execution evidence. Live native compilation and execution require a locally configured QNX SDK and target. This hosted demo is read-only sanitized evidence with no backend, private network, SSH, or native execution.</div>}
      {readinessQuery.isError && !isPublicDemoMode && <div className="connection-banner" role="status"><CircleAlert size={15} /> Backend readiness is unavailable. Historical evidence remains inspectable; native controls stay disabled.</div>}
      {projectsQuery.isError && !persistedSpec && <div className="connection-banner error" role="alert"><CircleAlert size={15} /> Local engineering backend is disconnected. Start it with <code>scripts\phase01_api.cmd</code>, then retry.</div>}
      <div className="workspace-scroll"><div className="workspace-content">{child}</div><footer className="footer-bar"><span>AEGIS RT · Engineering Studio <Badge tone="neutral">{isPublicDemoMode ? 'PUBLIC DEMO · RECORDED EVIDENCE' : 'v0.2 local'}</Badge></span><span>{persistedSpec ? `System digest ${savedDigest?.slice(0, 12) ?? '—'}` : 'No active system'}</span><span>Static analysis is not a schedulability proof.</span></footer></div>
    </main>
    {notice && <div className={`toast toast-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}><span className="toast-dot" />{notice.text}<button aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button></div>}
    {commandOpen && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false); }}><section className="command-palette" role="dialog" aria-modal="true" aria-label="Workspace command navigation"><div className="command-search"><Command size={17} /><input autoFocus aria-label="Search workspaces" placeholder="Search a workspace…" value={commandSearch} onChange={(e) => setCommandSearch(e.target.value)} /><kbd>ESC</kbd></div><div className="command-options">{navFiltered.map((item) => <button key={item.id} onClick={() => setWorkspaceTo(item.id)}><item.icon size={16} /><span>{item.label}</span><small>{item.group.toLowerCase()}</small><ArrowRight size={14} /></button>)}</div><div className="command-footer"><Keyboard size={13} /> Use Ctrl K to navigate · Esc to close</div></section></div>}
    {createDialogOpen && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreateDialogOpen(false); }}><section className="create-dialog" role="dialog" aria-modal="true" aria-labelledby="create-dialog-title"><div className="dialog-header"><div><div className="eyebrow">PROJECT WORKSPACE</div><h2 id="create-dialog-title">Create a project</h2></div><button className="icon-button" aria-label="Close dialog" onClick={() => setCreateDialogOpen(false)}><X size={16} /></button></div><p>Create a new system by copying the current contract. It receives its own stable identifier and version history.</p><label htmlFor="new-system-name">System identifier</label><input id="new-system-name" value={newSystemName} onChange={(event) => setNewSystemName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void createProject(); }} placeholder="e.g. line_controller" maxLength={32} /><small>Lowercase letters, digits and underscores. Must start with a letter.</small><div className="dialog-actions"><Button onClick={() => setCreateDialogOpen(false)}>Cancel</Button><Button variant="primary" onClick={() => void createProject()} disabled={Boolean(busy) || !slug(newSystemName)}><Plus size={15} /> Create project</Button></div></section></div>}
  </div>;
}

function specsEqualKeyed(spec?: SystemSpec, digest?: string | null): spec is SystemSpec {
  return Boolean(spec && digest);
}
