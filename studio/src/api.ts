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

export const api = {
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
