# From Communication Contracts to Verified Native QNX IPC with AEGIS RT

This codelab turns a supported communication contract into generated C, a QNX 8.0 build, a target run, an independent verdict, and an evidence export. It teaches a task on or for QNX 8.0. It is not a general QNX application framework or a safety certification.

> Before entering this tutorial for a prize, confirm your QNX Developer License permits the codelab/training-material activity. Review the [official QNX license guidance](https://qnx.software/en/developers/get-started/qnx-everywhere/licensing) and the terms governing your QNX account.

## Learning objectives

- Identify native QNX synchronous message passing in generated C.
- Declare supported request, response, timing and fault expectations.
- Validate, generate, cross-compile, deploy and run a bounded native experiment.
- Read an independent verdict and reproduce a detected response fault.
- Compare two implementation variants and export evidence.

## Prerequisites

- Windows 10/11 x64, Python 3.11+, Node.js 20.19+ or 22.12+, npm 10+, Git and OpenSSH.
- QNX SDP 8.0 installed and licensed separately.
- An authorized QNX 8.0.x x86_64 target reachable through the SSH alias qnx-lab.
- A verified SSH host key. The workflow requires BatchMode, StrictHostKeyChecking and its configured QNX MAC; do not weaken SSH policy.

Keep SDK, license, target image, SSH key and credentials outside the source tree. See [QNX licensing](https://qnx.software/en/developers/get-started/qnx-everywhere/licensing).

## 1. Check secure target connectivity

Run this in PowerShell:

```powershell
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o MACs=hmac-sha2-256-etm@openssh.com qnx-lab "uname -s; uname -r; uname -m"
```

Expected: QNX, a QNX 8.0.x release, and x86_64. If host-key validation fails, stop and verify the key out of band.

## 2. Install and start AEGIS RT

From the repository root:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Push-Location studio
npm ci
Pop-Location
$env:QNX_SDP_HOME = 'C:\path\to\your\qnx800'
scripts\start_all.cmd
```

Set QNX_SDP_HOME to your own installation folder containing qnxsdp-env.bat. Open http://127.0.0.1:5173. Wait for both SDK and qnx-lab target readiness to show READY. The API is at http://127.0.0.1:8765; OpenAPI reference is at /docs.

![Overview and target readiness](../../evidence/phase04/screenshots/00-overview.png)

## 3. Load and inspect the example

On Overview, load industrial_demo if needed. Open Architecture and inspect the services, synchronous edges and blocking warnings. The wider service graph is illustrative; native code generation currently runs the supported control_sensor_sample interface subset.

![Architecture Studio](../../evidence/phase04/screenshots/01-architecture.png)

## 4. Validate the contract

Open Contracts and select control_sensor_sample. The native subset supports synchronous QNX Msg, a u32 echo request/reply plus a monotonic timestamp, return_error, no retry, timing limits, and normal/incorrect_response scenarios.

Make a supported timing edit while keeping timeout, blocking budget and deadline consistent. Save a contract version, select Validate, and review diagnostics. Do not treat invalid or unsupported semantics as verified.

Equivalent parser and architecture checks:

```powershell
python -m aegisrt validate examples/industrial_control/system.json
python -m aegisrt analyze examples/industrial_control/system.json
```

![Contract editor](../../evidence/phase04/screenshots/02-contract-studio.png)

## 5. Generate and build native source

Open Compiler, select control_sensor_sample, generate and inspect system.c and plan.json. Confirm the contract digest, target architecture, variants, scenarios and timing bounds before selecting Build.

The server creates a channel, waits in MsgReceive, checks the received message and replies with MsgReply. The client attaches with ConnectAttach and calls MsgSend, which blocks until reply or timeout. TimerTimeout applies a monotonic send/reply timeout. system_sync replies inline; system_worker replies in a joined worker thread.

QNX 8.0 references: [MsgSend API](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html), [synchronous messaging](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Sync_messaging.html), and [message-passing API](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Message_API.html).

![Generated QNX C source](../../evidence/phase04/screenshots/02-generated-source.png)

Build both variants with the QNX SDP 8.0 qcc driver. Review exit status and binary hashes in the report. The public package contains source/hash evidence, not compiled executable bytes.

## 6. Run normal and deliberate-fault scenarios

Open Native Lab. Select both variants, both supported scenarios, and three repeats for a full matrix. Submit the bounded run once and follow its progress.

The normal case should satisfy payload and timing checks. incorrect_response intentionally increments the reply value; the independent checker should report the mismatch. A faulted test is successful only when the checker detects the expected violation. A run only counts as live if you just submitted it and its new status/results are visible.

![Native Lab readiness](../../evidence/phase04/screenshots/04-native-lab-ready.png)

## 7. Inspect the independent result

Open Verification and review status and scenario/variant coverage. The checker consumes native events independently of generated C control flow. Missing evidence is not PASS; it remains INCONCLUSIVE or BLOCKED based on run state.

![Independent verification](../../evidence/phase04/screenshots/04-independent-verification.png)

Recorded Phase 04 run 68a4bc7e732e418abe585475c99c038c has 12 invocations (three normal and three fault repeats for each variant). Its normal cases passed; all deliberately incorrect responses were detected.

## 8. Compare variants and inspect intelligence

Compare the two variants from a compatible complete run. A Phase 04 evidence-constrained recommendation selected system_sync for response latency using three normal/fault samples per variant. This is limited to observed evidence; it is not a general optimum or statistically significant result. QNX VirtualBox measurements are descriptive.

Engineering Intelligence includes impact, recommendation, regression, bounded exploration and stable-ID traceability. Exploration currently validates candidate configurations without executing or ranking them.

![Implementation comparison](../../evidence/phase04/screenshots/06-design-comparison.png)

## 9. Reproduce a counterexample

For a detected response violation, open Counterexample Studio and choose Reproduce. A new run uses the saved contract, scenario and variant; it must not overwrite its original evidence. Inspect the linked runs and terminal reproduction result.

Recorded Phase 04 reproduction fd08b914db7648e6b776a9e8238b2459 returned REPRODUCED and preserved original run 68a4bc7e732e418abe585475c99c038c.

![Counterexample result](../../evidence/phase04/screenshots/07-counterexample.png)

## 10. Export evidence

Open Evidence for the run and export a bundle. New bundles include contract, event evidence, derived report, traceability and generated text/report artifacts where available; QNX executable binaries are omitted.

Validate ZIP integrity:

```powershell
python -c "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(*z.namelist(),sep='\n')" path\to\aegis-export.zip
```

The two recorded Phase 04 exports passed CRC checks and contained no QNX executable signatures.

![Evidence export](../../evidence/phase04/screenshots/08-evidence-export.png)

## Expected results and boundaries

- Target: QNX 8.0.0 x86_64.
- Both variants built and ran; 12 invocations recorded.
- Normal results accepted; every deliberate response fault independently detected.
- Compatible comparison/recommendation and counterexample reproduction completed.
- Export ZIPs passed integrity checking without binaries.

Those are historical actual-target results. Running the codelab again creates new live evidence; repository screenshots/JSON are not a live execution.

Supported semantics are intentionally narrow. No general formal verification, deadlock-freedom/schedulability proof, safety certification, arbitrary service graphs, async IPC or physical hard-real-time guarantees are claimed. API is local-only and unauthenticated.

## Troubleshooting

| Symptom | Action |
|---|---|
| SDK unavailable | Load QNX SDP 8.0 or set QNX_SDP_HOME to the folder containing qnxsdp-env.bat, then restart the backend. |
| qnx-lab unavailable | Check target network/power and SSH alias; verify host key out of band. Never disable strict checking. |
| qcc build fails | Confirm the QNX SDP 8.0 x86_64 compiler variant and review the build report. |
| Unsupported contract | Return to supported transport/type/policy semantics, then validate again. |
| INCONCLUSIVE evidence | Inspect logs and raw events; missing records are not success. |
| Studio not loading | Check local ports 5173/8765 and process output. Both services bind to loopback. |

## Tutorial references

- [QNX SDP 8.0 MsgSend API](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html)
- [QNX SDP 8.0 synchronous messaging](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Sync_messaging.html)
- [QNX SDP 8.0 message-passing API](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Message_API.html)
- [QNX license options](https://qnx.software/en/developers/get-started/qnx-everywhere/licensing)
- [Hackathon rules](https://qnx.devpost.com/rules)
