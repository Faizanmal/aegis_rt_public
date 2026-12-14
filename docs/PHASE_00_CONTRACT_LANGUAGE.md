# Phase 00 contract language

[The version 1 schema](../schemas/contract.schema.json) and [echo contract](../schemas/echo.json) define a deliberately small local QNX experiment. A service identifier names one typed `echo` operation. The request carries one unsigned 32-bit value. The response carries the same value and an unsigned 64-bit timestamp sampled by the server just before reply preparation. This is an in-process native ABI with fixed struct sizes, request and response tags, exact received/source lengths and an expected reply buffer size.

| Declaration | Semantics |
| --- | --- |
| `timeout.after_ms` | Absolute monotonic expiration derived from the observable call start. Applies to both QNX `STATE_SEND` and `STATE_REPLY`. Tick resolution and scheduling can make return later than expiration. |
| `timing.blocking_budget_ms` | Inclusive bound from the timestamp before timer arming to `MsgSend` return, including both blocking phases and user-space measurement overhead. |
| `timing.response_deadline_ms` | Inclusive bound from operation start before attachment to successful return. Error paths are judged by their scenario and the call budget where a call occurs. |
| `timing.max_age_ms` | Inclusive bound from the server's reply sample to successful client return, using the same target clock. |
| `retry.policy` | `never`, with one attach attempt and at most one send. |
| `fallback.policy` | `return_error`, exposing the attachment or send error to the harness. A successful fault experiment can have a nonzero IPC error and a zero harness exit. |
| `verification` | Declares exactly the supported scenario list, the request value, and a minimum target-side injected reply delay. |

The parser rejects unsupported policy values and wire types, unknown properties, duplicate JSON keys, non-integer numeric tokens, unsafe service identifiers, times outside 1–10,000 ms, timeouts at or above the blocking budget, and reply delays at or below the blocking budget. It canonicalizes JSON and hashes it with SHA-256, then stores normalized nanosecond durations and scenario names in an immutable intermediate representation. The generator emits shared types, client, server, experiment entry point, Makefile and plan. Equivalent key ordering produces identical files.

| Scenario | Generated setup | Evidence required for a pass |
| --- | --- | --- |
| `normal` | Start the receiver and send one request. | Complete echo and reply events, matching sample, blocking budget, response deadline and freshness. |
| `no_receive` | Create the channel without a receiver and send once. | Complete call ending in timeout between the expiration and budget. |
| `delayed_reply` | Receive the request, wait at least the contracted fault delay, then attempt the reply. | Receive before the timeout, timeout within budget, confirmed injected delay and stale reply result. |
| `unavailable` | Destroy the private endpoint before attach and do not create a replacement. | Expected attach error and a complete trace containing no send. |
| `timeout` | Repeat the no-receiver setup and then open a timed receive window on the same channel. | Timed-out call within budget and an empty receive window following the timeout. |

The checker consumes the contract and raw event streams independently of C control flow. It verifies trace identity, occurrence, timing, order and payload. Malformed, absent or duplicate evidence yields `INCONCLUSIVE`, while a complete observation that violates an expected outcome yields `FAIL`. A verified unexpected outcome can fail a bundle that also contains gaps. Native bundles contain the collector's QNX release check, target description and local binary hashes. Treat those metadata as operator evidence, with SSH host authentication and build artifacts retained for review. Each run contains one operation. Timestamps are comparable within that operation.

Version 1 defines no multi-service dispatch, concurrent request correlation, cross-host data encoding, cache fallback, retry/replay semantics, side-effecting handlers or per-phase timing budgets. The public cross-process case is an isolated semantics experiment. A timeout after receive does not undo server work. [QNX MsgSend](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html)
