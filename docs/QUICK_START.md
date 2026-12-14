# Quick Start

## Flagship path

1. Start the app with `scripts\start_all.cmd` and wait for the header to show QNX SDK and target readiness.
2. On Overview, load the industrial control example if no project is open. The example is simulated and does not control physical equipment.
3. Open Architecture and review services, communication edges and blocking warnings.
4. Open Contracts. The supported contract semantics and validation errors are shown next to the editable values.
5. Open Compiler, Validate, Generate, inspect `system.c` and `plan.json`, then Build variants.
6. Open Native Lab. Select scenarios and variants, choose 1–5 repeats, and submit. The default set is the normal and intentional incorrect-response scenarios for both variants.
7. Follow progress and inspect the independent result in Verification. A deliberate fault is a successful test only when the checker detects it.
8. Use Event timeline, Counterexample, Intelligence, and Evidence for diagnosis, comparison, and export.

Execution requires a saved valid contract, loaded QNX SDK, and ready `qnx-lab` target. The backend pins target access to that alias.

## API and CLI

OpenAPI: `http://127.0.0.1:8765/docs`. Health: `GET /v1/health`; readiness: `GET /v1/readiness`.

```powershell
python -m aegisrt --help
python -m aegisrt validate examples/industrial_control/system.json
```

The CLI shares the parser, generator, builder, collector and independent checker used by the Studio. Build and run commands require a loaded QNX SDP environment.

## Inspect saved results offline

Use Evidence to select an already stored run and inspect its raw provenance and derived checker result. That view is historical evidence; it does not build, deploy or execute a new target run. Export integrity can be checked with Python's `zipfile` module.
