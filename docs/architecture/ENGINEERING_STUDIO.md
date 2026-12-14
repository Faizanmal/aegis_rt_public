# Engineering Studio architecture

## Runtime shape

The Studio is a Vite/React/TypeScript single-page application served by the existing FastAPI process when `studio/dist` exists. During development, Vite proxies `/v1` to the loopback API. TanStack Query owns server data and polling; local React state owns drafts, selected workspace, run controls and theme. React Flow powers the architecture graph.

The frontend calls the existing engineering core for specifications, validation, architecture analysis, generation, build, native run submission, status/log polling, raw evidence, counterexamples and ZIP export. The backend remains the only compiler, native executor and independent verifier.

## Native workflow

```mermaid
flowchart LR
  UI[Engineering Studio] --> API[FastAPI local API]
  API --> CONTRACT[Typed contract and analysis]
  API --> GEN[Deterministic QNX generator]
  GEN --> BUILD[QNX SDK build]
  BUILD --> COLLECT[Allowlisted qnx-lab collector]
  COLLECT --> RAW[Raw native evidence]
  RAW --> CHECK[Independent system checker]
  CHECK --> STORE[SQLite run history and reports]
  STORE --> UI
  STORE --> ZIP[Evidence ZIP]
```

Run requests specify only interface, bounded repeats, supported scenarios, supported implementation variants and an idempotency key. Both scenarios and variants default to the complete declared run. The API fingerprints all semantic execution choices before reusing a queued/completed run. Filtering is propagated into collection and expected-matrix verification while both binary hashes remain in provenance.

## Persistence and recovery

Contract versions, artifacts, run lifecycle, logs and report locations are persisted by the existing SQLite store. The Studio restores the active run from browser-local state and polls backend status/log endpoints; it does not synthesize progress events. Static production assets are mounted under the API after build.

## Scope

Native support stays within synchronous QNX Msg, the supported typed contract, system_sync/system_worker, normal and incorrect_response scenarios, and the qnx-lab target. The local API is loopback-only. Async IPC, arbitrary service graph deployment and formal timing/safety proofs are not implemented.
