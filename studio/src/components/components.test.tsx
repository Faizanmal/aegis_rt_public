import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import example from '../../../examples/industrial_control/system.json';
import { ContractStudio } from './ContractStudio';
import { VerificationStudio } from './VerificationStudio';
import { NativeExecutionLab } from './NativeExecutionLab';
import { EvidenceStudio } from './EvidenceStudio';
import { ArchitectureStudio } from './ArchitectureStudio';
import { EngineeringIntelligence } from './EngineeringIntelligence';
import { api } from '../api';
import type { SystemSpec, VerificationReport } from '../types';

const spec = example as SystemSpec;
const noOp = () => undefined;
function withClient(element: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{element}</QueryClientProvider>);
}

const report: VerificationReport = {
  result: 'PASS', evidence_complete: true,
  scenario_results: [
    { variant: 'system_sync', scenario: 'normal', repeat: 1, verdict: 'PASS', test_result: 'PASS', reason: 'response and runtime contract checks passed', blocking_ns: 50_000, response_ns: 110_000, age_ns: 20_000 },
    { variant: 'system_sync', scenario: 'incorrect_response', repeat: 1, verdict: 'FAIL', test_result: 'PASS', reason: 'intentional response violation detected from target evidence', blocking_ns: 48_000, response_ns: 105_000, age_ns: 18_000 },
  ],
  comparison: {},
  counterexample: null,
  limitations: ['QNX virtual machine timings are not physical hard real-time guarantees.'],
};

describe('workspace result and editor interactions', () => {
  it('distinguishes an expected negative scenario from an unexpected product failure', () => {
    withClient(<VerificationStudio report={report} spec={spec} onOpenTimeline={noOp} onOpenCounterexample={noOp} />);
    expect(screen.getByText('The checker verified the declared experiment.')).toBeInTheDocument();
    expect(screen.getByText('Expected violation detected')).toBeInTheDocument();
    expect(screen.getAllByText('incorrect_response').length).toBeGreaterThan(0);
    expect(screen.getByText('Complete')).toBeInTheDocument();
  });

  it('keeps invalid source text editable and reports its parse error', () => {
    const onSourceText = vi.fn();
    function Harness() {
      const [sourceText, setSourceText] = useState(JSON.stringify(spec, null, 2));
      return <ContractStudio spec={spec} interfaceId="control_sensor_sample" sourceText={sourceText}
        diagnostics={[]} dirty busy={false} onSelectInterface={noOp} onSourceText={(value) => { onSourceText(value); setSourceText(value); }}
        onSourceDraft={noOp} onChange={noOp} onSave={noOp} onValidate={noOp} />;
    }
    withClient(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: /json source/i }));
    const editor = screen.getByRole('textbox', { name: /system specification json source/i });
    fireEvent.change(editor, { target: { value: '{' } });
    expect(editor).toHaveValue('{');
    expect(screen.getByRole('alert')).toHaveTextContent(/expected property name/i);
    expect(onSourceText).toHaveBeenCalledWith('{');
  });

  it('edits supported timing through the architecture inspector and syncs to the canonical spec', () => {
    const onChange = vi.fn();
    const priorResizeObserver = globalThis.ResizeObserver;
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    try {
      withClient(<ArchitectureStudio spec={spec} selectedInterface="control_sensor_sample" onSelectInterface={noOp}
        onChange={onChange} onSave={noOp} dirty={false} busy={false} />);
      fireEvent.change(screen.getByRole('spinbutton', { name: /response deadline ms/i }), { target: { value: '250' } });
      expect(onChange).toHaveBeenCalledOnce();
      expect(onChange.mock.calls[0][0].interfaces[0].timing.response_deadline_ms).toBe(250);
      expect(screen.getByText('Potential blocking hazard')).toBeInTheDocument();
    } finally {
      if (priorResizeObserver) vi.stubGlobal('ResizeObserver', priorResizeObserver);
      else vi.unstubAllGlobals();
    }
  });

  it('keeps native execution disabled while target readiness is unavailable', async () => {
    vi.spyOn(api, 'history').mockResolvedValue({ runs: [] });
    withClient(<NativeExecutionLab spec={spec} interfaceId="control_sensor_sample" scenarios={['normal','incorrect_response']} onScenarios={noOp} variants={['system_sync','system_worker']} onVariants={noOp} diagnostics={[]}
      dirty={false} canExecute readiness={{ sdk: { status: 'ready' }, target: { status: 'unavailable', detail: 'connection refused' } }}
      busy="" repeats={1} onRepeats={noOp} onInterface={noOp} onBuild={noOp} onRun={noOp}
      onSetActiveRun={noOp} onCancel={noOp} onRefreshReadiness={noOp} />);
    expect(screen.getByText(/native target is not ready/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /run native scenarios/i })).toBeDisabled();
  });

  it('starts a saved evidence export from the Evidence Studio action', async () => {
    const run = { run_id: 'a'.repeat(32), system_id: spec.system_id, system_digest: 'b'.repeat(64), interface_id: 'control_sensor_sample', status: 'PASS', error: null, created_utc: '2026-01-01T00:00:00Z', updated_utc: '2026-01-01T00:00:00Z', has_counterexample: true };
    vi.spyOn(api, 'history').mockResolvedValue({ runs: [run] });
    vi.spyOn(api, 'evidence').mockResolvedValue({ origin: 'qnx_native', run_id: run.run_id, system_sha256: run.system_digest, interface_id: run.interface_id, target: { sysname: 'QNX', release: '8.0.0', uname: 'QNX x86_64' }, binary_sha256: {}, repeats: 1, runs: [] });
    const exportMock = vi.spyOn(api, 'export').mockResolvedValue(new Blob(['zip']));
    const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:evidence-test') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.isConnected).toBe(true);
    });
    try {
      withClient(<EvidenceStudio systemId={spec.system_id} activeRunId={run.run_id} activeRun={run} spec={spec} onSelectRun={noOp} onOpenTimeline={noOp} onOpenCounterexample={noOp} />);
      await screen.findByText('QNX native · qnx-lab');
      fireEvent.click(screen.getByRole('button', { name: /export evidence zip/i }));
      await waitFor(() => expect(exportMock).toHaveBeenCalledWith(run.run_id));
    } finally {
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate);
      else Reflect.deleteProperty(URL, 'createObjectURL');
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
      else Reflect.deleteProperty(URL, 'revokeObjectURL');
      anchorClick.mockRestore();
    }
  });

  it('renders stable traceability IDs as context-preserving navigation actions', async () => {
    const runId = 'c'.repeat(32);
    const trace = vi.spyOn(api, 'traceability').mockResolvedValue({ requirements: [{
      requirement_id: `REQ:${spec.system_id}:interfaces:control_sensor_sample`,
      contract_path: '$.interfaces[control_sensor_sample]', digest: 'd'.repeat(64),
      generated_artifacts: ['system.c', 'plan.json'], scenario_ids: ['normal'], native_run_ids: [runId],
      independent_verdicts: { [runId]: 'PASS' }, counterexample_run_ids: [runId], recommendation_run_ids: [runId],
      evidence_status: 'VERIFIED', status: 'SUPPORTED_VERIFIED',
    }], unsupported_requirements: [{ requirement_id: 'UNSUPPORTED:ipc:asynchronous', status: 'UNSUPPORTED' }] });
    const openContract = vi.fn(), openArtifact = vi.fn(), openScenario = vi.fn(), openRun = vi.fn(), openRecommendation = vi.fn();
    withClient(<EngineeringIntelligence systemId={spec.system_id} digest={'d'.repeat(64)} interfaceId="control_sensor_sample" runs={[]}
      onOpenContract={openContract} onOpenArtifact={openArtifact} onOpenScenario={openScenario} onOpenRun={openRun} onOpenRecommendation={openRecommendation} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Traceability' }));
    fireEvent.click(screen.getByRole('button', { name: 'Build traceability matrix' }));
    expect(await screen.findByText(`REQ:${spec.system_id}:interfaces:control_sensor_sample`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Contract' }));
    fireEvent.click(screen.getByRole('button', { name: 'system.c' }));
    fireEvent.click(screen.getByRole('button', { name: 'normal scenario' }));
    expect(screen.getByText('UNSUPPORTED:ipc:asynchronous')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Run ${runId.slice(0, 8)} · PASS` }));
    fireEvent.click(screen.getByRole('button', { name: `Evidence events ${runId.slice(0, 8)}` }));
    fireEvent.click(screen.getByRole('button', { name: `Recommendation ${runId.slice(0, 8)}` }));
    expect(openContract).toHaveBeenCalledWith('d'.repeat(64));
    expect(openArtifact).toHaveBeenCalledWith('system.c');
    expect(openScenario).toHaveBeenCalledWith('normal', runId);
    expect(openRun).toHaveBeenCalledWith(runId, 'verification');
    expect(openRun).toHaveBeenCalledWith(runId, 'timeline');
    expect(openRecommendation).toHaveBeenCalledWith(runId);
    trace.mockRestore();
  });
});
