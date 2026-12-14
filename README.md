# AEGIS RT

**Turn a QNX communication contract into inspectable native code, a real target run, and independently checked evidence.**

AEGIS RT is a Windows-hosted engineering studio for developers working with QNX 8.0. It connects a constrained contract model to generated C, QNX cross-compilation, execution on a configured QNX target, deterministic verification, and portable evidence. Its flagship industrial-control example is simulated and does not control physical equipment.

## Why AEGIS RT

QNX developers need to connect requirements such as message shape, blocking limits, response deadlines, and failure behavior to the IPC implementation and target evidence. AEGIS RT makes that path inspectable: requirements become a typed contract, a generator emits source, the toolchain builds it, the target runs it, and a separate checker evaluates the trace.

Generated code uses native QNX ChannelCreate, MsgReceive, MsgReply, ConnectAttach, MsgSend, TimerTimeout and ConnectDetach APIs. QNX SDP 8.0 qcc cross-compiles both implementation variants.

## Actual product screenshots

Engineering Studio captures at 1600×1000:

![Overview and target readiness](evidence/phase04/screenshots/00-overview.png)

![Architecture Studio](evidence/phase04/screenshots/01-architecture.png)

![Contract Studio](evidence/phase04/screenshots/02-contract-studio.png)

![Generated QNX C source](evidence/phase04/screenshots/02-generated-source.png)

![Native Execution Lab readiness](evidence/phase04/screenshots/04-native-lab-ready.png)

![Independent verification](evidence/phase04/screenshots/04-independent-verification.png)

![Counterexample reproduction](evidence/phase04/screenshots/07-counterexample.png)

![Evidence export](evidence/phase04/screenshots/08-evidence-export.png)

Additional actual screenshots are available under `evidence/phase04/screenshots/`.

## Verified workflow

1. Load industrial_demo and inspect the service graph.
2. Edit and validate a supported contract.
3. Generate QNX C source and a build plan.
4. Cross-compile both implementation variants with QNX SDP 8.0 qcc.
5. Deploy to the allowlisted qnx-lab target over strict SSH.
6. Run normal and deliberately incorrect-response scenarios.
7. Evaluate results with the independent deterministic checker.
8. Compare compatible variants, inspect/reproduce a counterexample, and export evidence.

Run 68a4bc7e732e418abe585475c99c038c recorded 12 invocations: two variants, two scenarios, three repeats. Normal samples passed and all injected incorrect responses were detected. Reproduction fd08b914db7648e6b776a9e8238b2459 reproduced a fault and preserved the original run. These QNX 8.0.0 x86_64 VirtualBox observations do not establish physical hard-real-time guarantees.

Selected sanitized JSON summaries and actual screenshots are under evidence/phase04/. No QNX executable, SDK, target image, SSH key or license file is included. Evidence records are historical, not live executions. The public copy does not ship the private SQLite run database or automatically import JSON snapshots as Studio history.

## Architecture

```mermaid
flowchart LR
  UI[React TypeScript Studio] --> API[Loopback FastAPI]
  API --> IR[Validated typed contract]
  IR --> GEN[Deterministic C generator]
  GEN --> QCC[QNX SDP 8.0 qcc]
  QCC --> SSH[Strict SSH to qnx-lab]
  SSH --> QNX[QNX 8.0 x86_64 target]
  QNX --> RAW[Native event evidence]
  RAW --> CHECK[Independent deterministic checker]
  CHECK --> STORE[SQLite reports and run history]
  STORE --> UI
  STORE --> ZIP[Portable evidence export]
```

The API is the execution boundary and binds to loopback. It constrains hosts/origins, request size, target, variants, scenarios, paths, repeat counts, timeouts and job concurrency. The deterministic checker—not an AI model—decides verification verdicts. There is no user authentication; do not expose the service to a LAN or public network. See [Architecture](docs/architecture/ENGINEERING_STUDIO.md) and [Security](docs/SECURITY_MODEL.md).

## Supported semantics

The native experiment supports synchronous QNX Msg with a u32 echo request and a u32 response plus monotonic timestamp, fixed return_error behavior, no retries, system_sync/system_worker variants, and normal/incorrect_response scenarios. The checker independently evaluates payload, event order, timings and contract bounds.

The larger example can describe a service graph, while native generation handles the supported single-interface subset. Unsupported transports and semantics are rejected or diagnosed. Exploration validates at most 12 candidates; it does not automatically execute or rank them.

## Install

Prerequisites: Windows 10/11 x64, Python 3.11+, Node.js 20.19+ or 22.12+, npm 10+, Git, OpenSSH, QNX SDP 8.0, and a configured QNX 8.0.x x86_64 target at SSH alias qnx-lab.

Obtain and license QNX yourself. Keep SDK, target images, license data, SSH keys and credentials outside the repository. Review current [QNX license information](https://qnx.software/en/developers/get-started/qnx-everywhere/licensing).

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Push-Location studio
npm ci
Pop-Location
```

Set QNX_SDP_HOME to the folder containing qnxsdp-env.bat, or load that script before starting the backend. Run scripts\start_all.cmd and open http://127.0.0.1:5173. API: http://127.0.0.1:8765; its OpenAPI page is /docs. Both services bind to loopback.

See [Installation](docs/INSTALLATION.md), [Quick Start](docs/QUICK_START.md), and the [QNX codelab](docs/codelabs/QNX_CONTRACT_TO_RUNTIME.md).

## CLI and tests

```powershell
python -m aegisrt --help
python -m aegisrt validate examples/industrial_control/system.json
python -m aegisrt analyze examples/industrial_control/system.json
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
Push-Location studio
npm test
npm run build
npm run test:e2e
Pop-Location
```

Phase 04 verified 46 Python tests, 12 Vitest tests, 5 Playwright tests and a production build. The complete Playwright native test requires the SDK and qnx-lab. Controlled negative-path tests use adapters and are identified in reports.

## Evidence and limitations

The checker distinguishes PASS, FAIL, BLOCKED and INCONCLUSIVE according to available evidence. Reproduction creates a new run with the original contract and does not overwrite its source. Recommendations use compatible observed evidence and small VM samples, without statistical guarantees. New evidence exports omit QNX executables.

No general formal verification, deadlock-freedom or schedulability proof, safety certification, arbitrary distributed graph execution, asynchronous IPC or guaranteed physical hard-real-time behavior is claimed. Active native jobs cannot be cancelled. Candidate exploration is validation-only. The API is local-only and unauthenticated. npm audit could not reach the registry and pip-audit was unavailable. See [Known Limitations](docs/KNOWN_LIMITATIONS.md).

## License and acknowledgements

AEGIS RT source is licensed under MIT; see [LICENSE](LICENSE). Direct dependency license metadata is summarized in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). QNX SDK/OS components are not included and remain governed by QNX licensing. QNX names are descriptive, not an endorsement.

