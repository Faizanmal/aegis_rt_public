# Local Engineering Core API

Base URL: `http://127.0.0.1:8765`. Start with `scripts/start_backend.cmd` after setting `QNX_SDP_HOME` or loading the QNX SDK environment; the backend launches Uvicorn on loopback. OpenAPI is available at `/docs` while running. JSON request models reject unknown fields and request bodies are capped at 1 MiB.

| Method and path | Purpose |
| --- | --- |
| `GET /v1/health` | Readiness and target allowlist. |
| `GET /v1/readiness` | Current SDK and qnx-lab readiness from host/target probes. |
| `POST /v1/specifications` | Save a validated version. Body: `{"specification": { ... }}`. |
| `GET /v1/specifications/{system_id}` | Read current canonical spec and digest. |
| `GET /v1/specifications/{system_id}/versions` and `/versions/{digest}` | List/read immutable contract versions. |
| `GET /v1/specifications/{system_id}/impact?from_digest=…&to_digest=…` | Deterministic supported-model impact classification and stale historical evidence. |
| `GET /v1/specifications/{system_id}/traceability?digest=…` | Stable requirement IDs linked to generated outputs, scenarios, runs, verdicts and counterexample/recommendation evidence. |
| `POST /v1/specifications/{system_id}/explore` | Bounded candidate validation. Body: `{"interface_id":"…","bounds":{"response_deadline_ms":[10,20]}}`; at most 12 candidates; this endpoint does not execute native candidates. |
| `POST /v1/specifications/{system_id}/validate` | Validate stored version. |
| `POST /v1/specifications/{system_id}/analyze` | Return architecture diagnostics and explicit non-proof claims. |
| `POST /v1/specifications/{system_id}/generate` | Body `{"interface_id":"..."}`; generate inspectable files and manifest. |
| `GET /v1/specifications/{system_id}/artifacts/{interface_id}/{name}` | Read only `system.c`, `plan.json` or `build-report.json`. |
| `POST /v1/specifications/{system_id}/build` | Compile both QNX x86_64 variants. |
| `POST /v1/specifications/{system_id}/runs` | Queue bounded native run. Body has interface, optional `target` (only `qnx-lab`), `repeats` 1–5, supported `scenarios`, supported `variants` and a client `request_key`. Scenario/variant selections default to the full declared set. Idempotency binds to a fingerprint of all run options. Returns HTTP 202 and run ID. |
| `GET /v1/runs/{run_id}` | Current run status and derived verification, when available. |
| `GET /v1/runs/{run_id}/logs` | Workflow progress events. |
| `POST /v1/runs/{run_id}/verify` | Re-evaluate preserved raw evidence with the deterministic checker. |
| `GET /v1/runs/{run_id}/comparison` | Evidence-derived variant measurements. |
| `GET /v1/runs/{run_id}/counterexample` | Reproduction artifact when a fault was detected. |
| `POST /v1/runs/{run_id}/reproduce` | Queue a new bounded native attempt using the original immutable contract and specific counterexample scenario/variant. Optional repeats 1–5. |
| `GET /v1/runs/{run_id}/reproduction` | Terminal reproduction classification and original-run linkage. |
| `POST /v1/intelligence/recommendations` | Evidence-constrained variant recommendation. Body: `{"run_id":"…","objective":"response_latency"}`; requires complete QNX 8.0 x86_64 evidence and at least three samples per variant/scenario. |
| `POST /v1/intelligence/regressions` | Compare compatible explicit baseline/current runs. Body includes IDs and optional 0–500% threshold. |
| `POST /v1/runs/{run_id}/cancel` | Cancel a queued job; active bounded subprocesses cannot be cancelled. |
| `GET /v1/runs/{run_id}/export` | Download ZIP with spec, native evidence, report, counterexample, generated text/report artifacts, traceability and run-scoped recommendation where evidence permits. Newly generated portable exports omit QNX executables. Returns 409 while evidence is not ready or unavailable. |

Invalid specifications return 422 with diagnostics. Unknown IDs return 404, running-job verification returns 409, a full queue returns 429, and unavailable evidence does not produce PASS. On API restart, persisted PENDING/RUNNING jobs are marked BLOCKED with an interruption event; the server never invents a completion verdict. Target execution is fixed to the configured alias; contracts and API bodies cannot provide shell commands.

The Python CLI (`python -m aegisrt --help`) provides validate, analyze, generate, build, run and verify operations without a browser.
