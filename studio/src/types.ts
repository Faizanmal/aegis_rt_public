export type Severity = 'error' | 'warning' | 'info';
export type Diagnostic = { code: string; severity: Severity; location: string; message: string };
export type Service = { id: string; role: 'sensor' | 'control' | 'diagnostics' | 'actuator' | 'generic'; criticality: 'critical' | 'noncritical' };
export type ContractInterface = {
  id: string;
  name: string;
  caller_service: string;
  server_service: string;
  transport: 'qnx_sync_msg' | string;
  request: 'u32' | string;
  response: { value: string; sample_ns: string } | string;
  timing: { blocking_budget_ms: number; response_deadline_ms: number; max_age_ms: number };
  timeout_behavior: string;
  retry_policy: string;
  idempotency: string;
  fallback_policy: string;
  response_validation: string;
  verification: string[];
  async_semantics?: string;
};
export type SystemSpec = {
  version: 2;
  system_id: string;
  services: Service[];
  interfaces: ContractInterface[];
  dependencies: { caller_service: string; server_service: string; interface_id: string }[];
  verification: { scenarios: string[] };
};
export type Project = { system_id: string; system_sha256: string; service_count: number; interface_count: number; updated_utc: string };
export type RunSummary = {
  run_id: string; system_id: string; system_digest: string; interface_id: string;
  status: string; error: string | null; created_utc: string; updated_utc: string;
  has_counterexample: boolean;
};
export type RunLog = { stage: string; message: string; created_utc: string };
export type RunEventLog = { run_id: string; events: RunLog[]; error: string | null };
export type ScenarioResult = {
  variant: string; scenario: string; repeat: number; verdict: string; test_result: string;
  reason: string; blocking_ns: number | null; response_ns: number | null; age_ns: number | null;
};
export type Measurement = { count: number; min: number; median: number; max: number };
export type ComparisonVariant = {
  blocking_ns: Measurement; response_ns: Measurement; age_ns: Measurement;
  normal_passes: number; fault_detected: number;
};
export type NativeEvent = {
  contract: string; system: string; interface: string; scenario: string; role: string;
  event: string; event_id: string; ns: number; data: number; errno: number; pid: number;
};
export type RawInvocation = { variant: string; scenario: string; repeat: number; exit: number | null; stdout: string; stderr: string };
export type RawEvidence = {
  origin: string; run_id: string; system_sha256: string; interface_id: string;
  target: { sysname: string; release: string; uname: string; artifact_directory?: string };
  binary_sha256: Record<string, string>; repeats: number; scenarios?: string[]; runs: RawInvocation[];
};
export type Counterexample = {
  format: string; system_sha256: string; interface_id: string; scenario: string;
  expected: { response_value: number; behavior: string };
  observed: { response_value: number; behavior: string };
  target: { sysname: string; release: string; uname: string; artifact_directory?: string };
  variant: string; binary_sha256: string; events: NativeEvent[]; reproduction: string; minimization: string;
};
export type VerificationReport = {
  result: 'PASS' | 'FAIL' | 'BLOCKED' | 'INCONCLUSIVE' | 'NOT RUN';
  target_provenance?: RawEvidence['target'];
  evidence_complete: boolean;
  scenario_results: ScenarioResult[];
  comparison: Record<string, ComparisonVariant>;
  counterexample?: Counterexample | null;
  limitations: string[];
};
export type Readiness = {
  backend: string;
  sdk: { status: 'ready' | 'unavailable'; compiler: string | null; detail: string | null };
  target: { status: 'ready' | 'unavailable'; release?: string; architecture?: string; detail?: string };
  target_allowlist: string[];
};
export type Artifact = { name: string; content: string; sha256: string };
export type Manifest = {
  version: number; system_id: string; system_sha256: string; interface_id: string;
  caller_service: string; server_service: string; scenarios: string[]; variants: string[];
  timing_ns: Record<string, number>; artifacts: Record<string, string>;
};
export type ApiError = Error & { status?: number; details?: unknown };
