# Contributing

1. Read [installation](INSTALLATION.md), [supported contract semantics](PHASE_00_CONTRACT_LANGUAGE.md), and the [security model](SECURITY_MODEL.md).
2. Keep changes inside the declared QNX contract subset unless compiler, generator, native probes, independent checker, UI diagnostics and evidence are extended together.
3. Preserve accepted phase commits and genuine historical evidence. Do not replace measured evidence with fixtures.
4. Run the relevant Python and frontend regression suites and production build. Native acceptance requires a real configured QNX target; state when it was not run.
5. Do not commit SDK files, VM images, private keys, license data, local environment files, or uncertainly redistributable binaries.
6. Keep the API loopback-only and retain strict SSH host-key checking and target allowlisting.

Pull requests should identify the contract semantics changed, the checker coverage added, commands executed, actual native run IDs (if any), and remaining limitations.
