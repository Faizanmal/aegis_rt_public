# Troubleshooting

| Symptom | Check |
|---|---|
| API reports SDK unavailable | Load QNX SDP 8.0 with `qnxsdp-env.bat`, or set `QNX_SDP_HOME`, then restart `scripts\start_backend.cmd`. Check that `qcc` and `QNX_TARGET` exist in that process. |
| Target shows unavailable | Confirm VirtualBox target is running and `ssh qnx-lab` works in the same account. Verify the host key and MAC policy; do not disable strict checking. |
| Native run is BLOCKED | Open its event log and inspect the bounded error. Confirm the target is QNX 8.0.x x86_64 and reachable. Submit a new run only after the cause is corrected. |
| Build variants disabled | Save the contract version, resolve validation errors, and generate source before building. |
| Evidence is INCONCLUSIVE | Inspect missing or duplicate events, target provenance, raw run matrix, and independent checker reasons. Missing evidence is never treated as PASS. |
| Studio says backend disconnected | Check `http://127.0.0.1:8765/v1/health`, then restart the API window. Ensure no other service occupies port 8765. |
| Studio dependencies unavailable | Run `npm ci` from `studio` with a supported Node.js release. |
| Evidence ZIP cannot be opened | Re-export the completed run and run `python -c "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip())" <path-to-zip>`. `None` means ZIP CRC checks passed. |
