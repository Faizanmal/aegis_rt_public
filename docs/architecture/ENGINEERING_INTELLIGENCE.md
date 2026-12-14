# Engineering intelligence

## Scope

This module provides deterministic analysis for the supported version 2 system contract and the existing QNX workflow. It operates on immutable contract digests, generated plans and artifacts, raw native evidence, and the independent `verification.system_check` report. It does not infer arbitrary program dependencies, solve a general scheduling model, run AI-generated commands, or replace the verifier.

## Contract impact

`GET /v1/specifications/{system_id}/impact?from_digest=…&to_digest=…` resolves both versions from the persisted version table and compares services, interfaces, dependencies, fields and declared scenarios. Each field change is classified as configuration, behavioral or verification. The result lists supported generated artifacts and scenarios affected by the explicit contract model. Historical run identifiers remain attached to the old digest and are marked inapplicable to a changed digest.

The analysis covers compiler-visible version 2 contract entities only. It does not claim whole-program dependency analysis. Timing, request/response, timeout and fallback field changes are behavioral. Transport/role/criticality configuration and scenario declarations receive their relevant classifications.

## Evidence-guided recommendations

`POST /v1/intelligence/recommendations` accepts a completed run and an optional explicit objective (`response_latency` or `blocking_duration`). The API confines reads to the native raw-evidence and derived-report roots, resolves the run's immutable contract, and reconstructs the generated plan. Eligibility requires QNX 8.0 x86_64 provenance, complete independent verification, matching contract/interface identity, both generated binary hashes, both variants, both supported scenarios, and at least three normal and deliberate-fault samples per variant.

Normal samples must satisfy contract timing and response checks. Every fault sample must be correctly detected by the independent harness. Hard constraints are applied before objective comparison. Output includes counts, min/median/max/range for blocking, response and age measurements, rejection reasons, run ID, contract digest, objective and limitations. If prerequisites fail, the response is `INSUFFICIENT_EVIDENCE`, `INCOMPATIBLE_COMPARISON` or `NO_CANDIDATE_SATISFIES_REQUIREMENTS`; it cannot silently rank partial results. “Recommended” means only preferred within these observed samples and this target.

## Bounded design exploration

`POST /v1/specifications/{system_id}/explore` accepts at most four values per supported timing field, variant or scenario. Values are validated against the implemented v2 schema and semantic parser. The Cartesian product is capped at 12. The API labels valid candidates `VALIDATED_NOT_EXECUTED` and invalid candidates `ANALYTICALLY_REJECTED`, with parser diagnostics. It never queues native jobs. Since these candidate configurations have no execution measurements, ranking is explicitly unavailable. A user can submit a separate bounded native run from Native Lab after selecting a saved contract version.

This remains a deliberately partial acceptance gate: it does not provide an integrated “execute selected candidate” action, comparative candidate measurements, or objective ranking. No constraint solver was added because schema validation and the contract parser are the authoritative checks for this bounded subset.

## Counterexample reproduction

`POST /v1/runs/{run_id}/reproduce` reads the saved counterexample and uses its original immutable contract digest, interface, scenario and variant. It supports only the existing `incorrect_response` scenario and known variants, uses fixed `qnx-lab`, bounds repeats to 1–5, and submits through the existing single-worker bounded queue. A SQLite reproduction link preserves both records. The new run writes new raw/derived/counterexample artifacts; it does not overwrite the original.

`GET /v1/runs/{reproduction_run_id}/reproduction` returns `PENDING`, `BLOCKED`, `INCONCLUSIVE`, `REPRODUCED` or `NOT_REPRODUCED_IN_THIS_ATTEMPT`. `REPRODUCED` requires an independently detected deliberate violation and an observed response value matching the original counterexample. A passing later attempt does not reclassify the original failure.

## Regression comparison

`POST /v1/intelligence/regressions` requires explicit baseline and current run IDs and a bounded threshold (0–500%). It checks system/interface, schema version, supported interface and service semantics, dependencies, target architecture/runtime, and normalized compiler command configuration. Contract digest may differ for a timing-only change; incompatible message/runtime semantics cannot be compared. Scenario and variant selection reductions are reported as coverage deltas rather than hidden. It pairs verifier-harness outcomes by variant/scenario/repeat, exposes missing rows and coverage, and compares descriptive normal-sample medians against the threshold. A threshold flag is an observed delta, not statistical significance.

The current endpoint does not persist a named regression comparison in the database. The browser workflow preserves its actual response under `evidence/phase03/api/regression-comparison.json`.

## Requirements traceability and exports

`GET /v1/specifications/{system_id}/traceability?digest=…` emits stable IDs (`REQ:{system}:{collection}:{entity}`) for supported services, interfaces and dependencies. Rows include contract path/digest, available generated artifact names, declared scenarios, native run IDs, independent report outcomes, counterexample run IDs, completed recommendation outcomes, and explicit `SUPPORTED_UNTESTED`, `SUPPORTED_VERIFIED`, `SUPPORTED_FAILED` or partial evidence states. A separate stable `UNSUPPORTED:` list names transport, message, async, scenario and policy capabilities rejected by this contract subset. Because unsupported contracts cannot be saved by the parser, these entries describe scope limitations rather than unsupported fields found in a persisted contract.

The Engineering Intelligence workspace exposes impact, recommendation, regression, traceability and exploration API results. Traceability rows use stable `REQ:` identifiers and provide navigation to the saved contract version, generated source/manifest, declared scenario, native run, event timeline, available counterexample and recommendation workflow. Links are emitted only for artifact/run records returned by the API; absent records are shown as unlinked. Studio project selection and active run are retained across workspace navigation. Evidence ZIP export includes `traceability.json` and a run-scoped `recommendation.json` when evidence is available. A ZIP does not implicitly include a regression result that was computed for a separately chosen pair of runs. Newly generated exports omit QNX executable binaries; retained historical Phase 03 ZIPs are unchanged.

## API and security boundary

All new routes remain under the local FastAPI service. Existing request-size/origin middleware, loopback binding, fixed target, strict SSH host verification, evidence path confinement and run queue remain in force. Request models reject extra fields. Candidate count, repeats, threshold and supported strings are bounded. The optional AI provider interface was not implemented; the Studio remains usable with deterministic analysis only.

## Claims and limitations

- Measurements describe these QNX 8.0 x86_64 VirtualBox runs. They are not physical hard real-time guarantees.
- No statistical significance, schedulability proof, formal safety proof or arbitrary source-code analysis is claimed.
- The generated implementation remains synchronous QNX Msg with `u32` echo semantics, `return_error`, no retry and the existing two variants.
- Exploration validates candidates but does not execute or rank them.
- Traceability navigation covers supported saved entities and available evidence records; it is not a general navigation system for unsupported contract semantics.
