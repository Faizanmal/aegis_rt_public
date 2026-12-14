# Known Limitations

- Native code generation supports the declared synchronous QNX Msg `u32` echo subset, fixed error behavior, and two implementation variants only.
- The example models simulated industrial control services and does not control hardware.
- Static architecture diagnostics are warnings and checks, not a formal schedulability, deadlock or safety proof.
- Exploration currently validates at most 12 candidates but does not execute them as a batch or produce a measured ranking. Native candidate execution and ranking remain partial.
- Traceability IDs and related records are navigable in Studio for the supported contract, generated files, declared scenarios, stored runs, independent verdicts and available counterexamples/recommendation runs. Unsupported scope stays explicitly unlinked.
- Recommendation evidence requires complete repeated QNX 8.0 x86_64 observations. VM timings and small samples are descriptive, not guarantees or statistical claims.
- Physical hard real-time guarantees, safety certification, arbitrary service graphs, asynchronous IPC, retries/fallback, remote execution and autonomous AI repair are not implemented.
- Active native jobs cannot be cancelled; queued work can. Restarted jobs without terminal evidence are marked BLOCKED.
- No named persistent regression-comparison entity or click-through for every unsupported contract field is provided.
