# Security Model

## Trust boundaries

- The Studio and API are a single-user local workstation tool. The API listens on `127.0.0.1:8765`; Vite listens on `127.0.0.1:5173`.
- The API rejects unexpected `Host` values and browser `Origin` values, bounds request bodies to 1 MiB, rejects unknown JSON fields, and does not accept target shell commands.
- Native access is fixed to SSH alias `qnx-lab`, QNX 8.0.x x86_64, strict host-key checking and the configured MAC.
- The existing worker queue executes one native workflow at a time; request idempotency keys prevent duplicate submission. Run repeats are bounded to five through the API.
- Generated paths are confined below `build/systems`; evidence reads are confined below the evidence roots. Remote staging names are validated before cleanup.

## Safe use

Do not expose the API or Vite server on a LAN or public interface. There is no user authentication. Keep SSH keys, QNX credentials and license files outside the repository. Inspect stdout/stderr and evidence bundles before sharing them. Historical export archives may include QNX-generated executables; use only after redistribution rights are clear.

## Limits

The API is not a multi-user service or a remote execution broker. Hostile local code, a compromised workstation, and malicious processes with access to the same filesystem are outside the security boundary. Abrupt host failure may leave a uniquely named remote staging folder; ordinary successful/failed collection attempts have bounded commands and cleanup. No physical safety or real-time certification is implied.
