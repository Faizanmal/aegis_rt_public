import type {
  Artifact, Counterexample, Diagnostic, Manifest, Project, RawEvidence, Readiness,
  RunEventLog, RunSummary, SystemSpec, VerificationReport,
} from './types';

export class ApiClientError extends Error {
  constructor(message: string, public status?: number, public details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/v1${path}`, {
      ...init,
      headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout = error instanceof DOMException && error.name === 'TimeoutError';
    throw new ApiClientError(isTimeout
      ? 'The local engineering service took too long to respond.'
      : 'The local engineering service is disconnected. Start the AEGIS RT backend and try again.');
  }
  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const detail = typeof body === 'object' && body !== null ? (body as { detail?: unknown }).detail : body;
    const message = typeof detail === 'string' ? detail
      : detail ? JSON.stringify(detail) : `Request failed with HTTP ${response.status}`;
    throw new ApiClientError(message, response.status, detail);
  }
  return body as T;
}

const post = (body?: unknown): RequestInit => ({ method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const localApi = {
  health: () => request<{ status: string; service: string; target_allowlist: string[]; execution_scope: string }>('/health'),
  readiness: () => request<Readiness>('/readiness', undefined, 10_000),
  projects: () => request<{ projects: Project[] }>('/specifications'),
  example: (id = 'industrial_control') => request<{ example_id: string; title: string; description: string; system: SystemSpec }>(`/examples/${encodeURIComponent(id)}`),
  loadExample: (id = 'industrial_control') => request<{ result: string; system_id: string; system_sha256: string; system: SystemSpec; diagnostics: Diagnostic[] }>(`/examples/${encodeURIComponent(id)}/load`, post()),
  specification: (id: string) => request<{ system: SystemSpec; system_sha256: string; diagnostics: Diagnostic[] }>(`/specifications/${encodeURIComponent(id)}`),
  specificationVersion: (id: string, digest: string) => request<{ system: SystemSpec; system_sha256: string; diagnostics: Diagnostic[] }>(`/specifications/${encodeURIComponent(id)}/versions/${encodeURIComponent(digest)}`),
  versions: (id: string) => request<{ system_id: string; versions: { system_sha256: string; created_utc: string }[] }>(`/specifications/${encodeURIComponent(id)}/versions`),
  saveSpecification: (system: SystemSpec) => request<{ result: string; system_id: string; system_sha256: string; diagnostics: Diagnostic[] }>('/specifications', post({ specification: system })),
  validate: (id: string) => request<{ result: string; system_id: string; system_sha256: string; diagnostics: Diagnostic[] }>(`/specifications/${encodeURIComponent(id)}/validate`, post()),
  analyze: (id: string) => request<{ result: string; system_id: string; service_count: number; interface_count: number; diagnostics: Diagnostic[]; claims: Record<string, boolean> }>(`/specifications/${encodeURIComponent(id)}/analyze`, post()),
  generate: (id: string, interfaceId: string) => request<{ result: string; generated_path: string; manifest: Manifest; warnings: Diagnostic[] }>(`/specifications/${encodeURIComponent(id)}/generate`, post({ interface_id: interfaceId })),
  artifact: (id: string, interfaceId: string, name: 'system.c' | 'plan.json' | 'build-report.json') => request<Artifact>(`/specifications/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(interfaceId)}/${encodeURIComponent(name)}`),
  build: (id: string, interfaceId: string) => request<{ result: string; builds: Record<string, { exit: number; stdout: string; stderr: string }>; binary_sha256: Record<string, string> }>(`/specifications/${encodeURIComponent(id)}/build`, post({ interface_id: interfaceId }), 180_000),
  submitRun: (id: string, interfaceId: string, repeats: number, requestKey: string, scenarios: string[], variants: string[]) => request<{ run_id: string; status: string; target: string }>(`/specifications/${encodeURIComponent(id)}/runs`, post({ interface_id: interfaceId, repeats, request_key: requestKey, scenarios, variants }), 15_000),
  run: (id: string) => request<RunSummary & { verification?: VerificationReport }>(`/runs/${encodeURIComponent(id)}`),
  history: (systemId?: string, limit = 50) => request<{ runs: RunSummary[] }>(`/runs?limit=${limit}${systemId ? `&system_id=${encodeURIComponent(systemId)}` : ''}`),
  logs: (id: string) => request<RunEventLog>(`/runs/${encodeURIComponent(id)}/logs`),
  evidence: (id: string) => request<RawEvidence>(`/runs/${encodeURIComponent(id)}/evidence`),
  verify: (id: string) => request<VerificationReport>(`/runs/${encodeURIComponent(id)}/verify`, post()),
  counterexample: (id: string) => request<Counterexample>(`/runs/${encodeURIComponent(id)}/counterexample`),
  reproduce: (id: string, repeats = 1) => request<{ run_id: string; original_run_id: string; status: string; scenario: string; variant: string }>(`/runs/${encodeURIComponent(id)}/reproduce`, post({ repeats })),
  reproduction: (id: string) => request<{ outcome: string; original_run_id: string; run_id: string; status: string; original_preserved: boolean }>(`/runs/${encodeURIComponent(id)}/reproduction`),
  recommendation: (run_id: string, objective?: string) => request<Record<string, unknown>>('/intelligence/recommendations', post({ run_id, ...(objective ? { objective } : {}) })),
  regression: (baseline_run_id: string, current_run_id: string, threshold_percent = 20) => request<Record<string, unknown>>('/intelligence/regressions', post({ baseline_run_id, current_run_id, threshold_percent })),
  impact: (system_id: string, from_digest: string, to_digest: string) => request<Record<string, unknown>>(`/specifications/${encodeURIComponent(system_id)}/impact?from_digest=${encodeURIComponent(from_digest)}&to_digest=${encodeURIComponent(to_digest)}`),
  traceability: (system_id: string, digest: string) => request<Record<string, unknown>>(`/specifications/${encodeURIComponent(system_id)}/traceability?digest=${encodeURIComponent(digest)}`),
  explore: (system_id: string, interface_id: string, bounds: Record<string, number[]>) => request<Record<string, unknown>>(`/specifications/${encodeURIComponent(system_id)}/explore`, post({ interface_id, bounds })),
  comparison: (id: string) => request<Record<string, VerificationReport['comparison'][string]>>(`/runs/${encodeURIComponent(id)}/comparison`),
  cancel: (id: string) => request<{ run_id: string; result: string; detail?: string }>(`/runs/${encodeURIComponent(id)}/cancel`, post()),
  export: async (id: string): Promise<Blob> => {
    let response: Response;
    try {
      response = await fetch(`/v1/runs/${encodeURIComponent(id)}/export`, { signal: AbortSignal.timeout(120_000) });
    } catch {
      throw new ApiClientError('Evidence export failed because the backend is disconnected or timed out.');
    }
    if (!response.ok) {
      const text = await response.text();
      throw new ApiClientError(text || `Export failed with HTTP ${response.status}`, response.status);
    }
    return response.blob();
  },
};

export const isPublicDemoMode = import.meta.env.VITE_APP_MODE === 'public-demo';
const DEMO_RUN = '68a2c691cc92479fa62f827c055c8d79';
const DEMO_REPRO = '1c9022e0db444577b75fcb7b91b558b8';
async function demoFile<T>(name: string): Promise<T> {
  const response = await fetch(`/demo-data/${name}.json`);
  if (!response.ok) throw new ApiClientError(`Public demo evidence ${name} is unavailable.`);
  return response.json() as Promise<T>;
}
async function demoText(path: string): Promise<string> {
  const response = await fetch(`/demo-data/${path}`);
  if (!response.ok) throw new ApiClientError(`Public demo artifact ${path} is unavailable.`);
  return response.text();
}
const unavailable = (): never => { throw new ApiClientError('This public demo is read-only. Follow the installation guide to use the local engineering service.'); };
const publicDemoApi = {
  health: async () => ({ status: 'static-demo', service: 'AEGIS RT public evidence viewer', target_allowlist: [], execution_scope: 'read-only recorded evidence' }),
  readiness: async () => ({ backend: 'static-public-demo', sdk: { status: 'unavailable' as const, compiler: null, detail: 'Native execution is disabled in this hosted public demo.' }, target: { status: 'unavailable' as const, release: 'QNX 8.0.0 (historical evidence)', architecture: 'x86_64', detail: 'Recorded evidence only. No target connection is configured.' }, target_allowlist: [] }),
  projects: async () => ({ projects: [{ system_id: 'industrial_demo', system_sha256: '771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd', service_count: 4, interface_count: 2, updated_utc: '' }] }),
  example: async () => ({ example_id: 'industrial_control', title: 'Industrial control reference', description: 'Sanitized demonstration system', system: await demoFile<SystemSpec>('system') }),
  loadExample: unavailable,
  specification: async () => ({ system: await demoFile<SystemSpec>('system'), system_sha256: '771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd', diagnostics: [] as Diagnostic[] }),
  specificationVersion: async (_id: string, digest: string) => publicDemoApi.specification().then((v) => ({ ...v, system_sha256: digest })),
  versions: async () => ({ system_id: 'industrial_demo', versions: [{ system_sha256: '771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd', created_utc: '' }] }),
  saveSpecification: unavailable, validate: unavailable, analyze: unavailable,
  generate: async (_id: string, _interfaceId: string) => ({ result: 'RECORDED ARTIFACT', generated_path: 'Sanitized generated artifact from the published release', manifest: await demoFile<Manifest>('generated/plan'), warnings: [] as Diagnostic[] }),
  artifact: async (_id: string, _interfaceId: string, name: 'system.c' | 'plan.json' | 'build-report.json') => {
    if (name === 'build-report.json') throw new ApiClientError('No public build report is included for the Phase 05 contract digest.');
    const files: Record<string, { path: string; sha256: string }> = {
      'system.c': { path: 'generated/system.c', sha256: 'd0ed75f79b7b4d6aaf5b37304e1f1eabdf86ec6d1c263e1f3f7c28770c04953b' },
      'plan.json': { path: 'generated/plan.json', sha256: 'f18bdb2240a1f0f9f17372a6b0f00d387d02c05298263235fe18e42ed89b3a6c' },
    };
    const item = files[name];
    return { name, content: await demoText(item.path), sha256: item.sha256 };
  },
  build: unavailable, submitRun: unavailable,
  run: async (id: string) => {
    const source = await demoFile<any>('native-run');
    const results = id === DEMO_REPRO ? (await demoFile<any>('counterexample-reproduction')).scenario_results : source.scenario_results;
    const variants = [...new Set(results.map((row: any) => row.variant))] as string[];
    const comparison = Object.fromEntries(variants.map((variant) => {
      const rows = results.filter((row: any) => row.variant === variant);
      const measurement = (field: 'blocking_ns' | 'response_ns' | 'age_ns') => {
        const values = rows.map((row: any) => row[field]).filter((value: unknown): value is number => typeof value === 'number');
        const value = values[0] ?? 0;
        return { count: values.length, min: Math.min(...values), median: value, max: Math.max(...values) };
      };
      return [variant, { blocking_ns: measurement('blocking_ns'), response_ns: measurement('response_ns'), age_ns: measurement('age_ns'), normal_passes: rows.filter((row: any) => row.scenario === 'normal' && row.verdict === 'PASS').length, fault_detected: rows.filter((row: any) => row.scenario === 'incorrect_response' && row.verdict === 'FAIL' && row.test_result === 'PASS').length }];
    }));
    return { run_id: id, system_id: 'industrial_demo', system_digest: source.system_sha256, interface_id: source.interface_id, status: 'PASS', error: null, created_utc: '', updated_utc: '', has_counterexample: true, verification: { result: 'PASS', target_provenance: { sysname: 'QNX', release: '8.0.0', uname: 'x86_64' }, evidence_complete: true, scenario_results: results, comparison, limitations: ['Historical sanitized evidence. This page does not execute on a QNX target.'] } };
  },
  history: async () => ({ runs: [DEMO_RUN, DEMO_REPRO].map((run_id) => ({ run_id, system_id: 'industrial_demo', system_digest: '771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd', interface_id: 'control_sensor_sample', status: 'PASS', error: null, created_utc: '', updated_utc: '', has_counterexample: true })) }),
  logs: async (id: string) => ({ run_id: id, error: null, events: [{ stage: 'RECORDED', message: 'Sanitized historical evidence loaded from the public release.', created_utc: '' }] }),
  evidence: async (id: string) => {
    if (id === DEMO_REPRO) {
      const repro = await demoFile<any>('counterexample-reproduction');
      const source = await demoFile<any>('native-run');
      return { origin: 'sanitized-phase05-reproduction-summary', run_id: id, system_sha256: source.system_sha256, interface_id: source.interface_id, target: { sysname: 'QNX', release: '8.0.0', uname: 'x86_64' }, binary_sha256: source.binary_sha256, repeats: repro.repeat, scenarios: [repro.scenario], runs: [] };
    }
    const e = await demoFile<any>('native-run');
    return { origin: 'sanitized-public-release', run_id: e.run_id, system_sha256: e.system_sha256, interface_id: e.interface_id, target: { sysname: 'QNX', release: '8.0.0', uname: 'x86_64' }, binary_sha256: e.binary_sha256, repeats: e.repeats, scenarios: e.scenarios, runs: e.invocations.map((i: any) => ({ ...i, stdout: '', stderr: '' })) };
  },
  verify: unavailable,
  counterexample: async () => {
    const e = await demoFile<any>('counterexample-events');
    return { format: 'sanitized-recorded-counterexample', system_sha256: e.system_sha256, interface_id: e.interface_id, scenario: e.scenario, expected: { response_value: e.expected, behavior: 'response matches the requested value' }, observed: { response_value: e.observed, behavior: 'incorrect response detected by the client' }, target: { sysname: 'QNX', release: '8.0.0', uname: e.target.uname }, variant: e.variant, binary_sha256: e.binary_sha256, events: e.events, reproduction: 'Recorded evidence from run ' + e.run_id, minimization: 'Sanitized event excerpt from the recorded native run.' };
  },
  reproduce: unavailable,
  reproduction: async () => ({ outcome: 'REPRODUCED', original_run_id: DEMO_RUN, run_id: DEMO_REPRO, status: 'PASS', original_preserved: true }),
  recommendation: async () => demoFile('recommendation'), regression: async () => demoFile('regression'), impact: unavailable, traceability: async () => demoFile('traceability'), explore: async () => demoFile('exploration'),
  comparison: async (id: string) => (await publicDemoApi.run(id)).verification?.comparison ?? {}, cancel: unavailable,
  export: async () => {
    const [verification, counterexample] = await Promise.all([demoFile('native-run'), demoFile('counterexample-events')]);
    const bundle = { format: 'AEGIS RT sanitized public evidence bundle v1', records: [
      { source: 'evidence/phase05/sanitized-native-run.json', record: verification },
      { source: 'evidence/phase04/api/native-evidence.json, system_sync / incorrect_response / repeat 1 event excerpt', record: counterexample },
    ], note: 'These are distinct historical records with distinct run IDs and contract digests. No new native execution occurred.' };
    return new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  },
};
export const api = (isPublicDemoMode ? publicDemoApi : localApi) as typeof localApi;

export function downloadBlob(blob: Blob, safeFileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  const finalName = safeFileName.split(/[\\/]/).pop() ?? '';
  anchor.download = finalName.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^\.+/, '') || 'evidence.zip';
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function newRequestKey(): string {
  return crypto.randomUUID().replaceAll('-', '').toLowerCase();
}
