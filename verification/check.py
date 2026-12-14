"""Derive verdicts from raw event streams and the original contract."""
import argparse
import json
import re
import statistics
from pathlib import Path

from compiler.contract import Contract, load_contract, strict_json

VARIANTS = ("sync", "worker")
EXPECTED = {
    "normal": {"call_start", "received", "reply_start", "replied", "ok", "sample"},
    "no_receive": {"call_start", "timeout"},
    "delayed_reply": {"call_start", "received", "timeout", "reply_start", "stale_reply"},
    "unavailable": {"unavailable"},
    "timeout": {"call_start", "timeout", "probe_start", "queue_empty"},
}
ERROR_EVENTS = {"timeout", "stale_reply", "queue_empty", "unavailable"}


def check_run(contract: Contract, variant: str, scenario: str, run: dict) -> dict:
    def verdict(result, reason, **measurements):
        return {"result": result, "reason": reason, **measurements}

    if not isinstance(run, dict) or type(run.get("exit")) is not int:
        return verdict("INCONCLUSIVE", "missing process exit status")
    if not isinstance(run.get("stdout"), str) or not isinstance(run.get("stderr"), str):
        return verdict("INCONCLUSIVE", "missing process streams")
    if run["exit"] == 255:
        return verdict("INCONCLUSIVE", "SSH transport failed")
    if run["exit"] != 0:
        if scenario == "normal":
            try:
                for line in run["stdout"].splitlines():
                    row = strict_json(line)
                    if (isinstance(row, dict)
                            and (row.get("contract"), row.get("variant"), row.get("scenario"))
                            == (contract.digest, variant, scenario)
                            and row.get("event") == "reply_start"
                            and type(row.get("data")) is int
                            and row["data"] != contract.request_value):
                        return verdict("FAIL", "target reply value differs from request",
                                       observed_value=row["data"],
                                       expected_value=contract.request_value)
            except (ValueError, RecursionError):
                pass
        return verdict("FAIL", f"target process exited {run['exit']}")
    if run["stderr"].strip():
        return verdict("INCONCLUSIVE", "unexpected diagnostic output")
    events = {}
    keys = {"contract", "variant", "scenario", "event", "ns", "data", "errno"}
    try:
        for line in run["stdout"].splitlines():
            row = strict_json(line)
            if not isinstance(row, dict) or set(row) != keys:
                raise ValueError("invalid event fields")
            if (row["contract"], row["variant"], row["scenario"]) != (contract.digest, variant, scenario):
                raise ValueError("event identity mismatch")
            if type(row["event"]) is not str or any(
                type(row[key]) is not int or not 0 <= row[key] <= 2**64 - 1
                for key in ("ns", "data", "errno")
            ):
                raise ValueError("invalid event types")
            if row["event"] in events:
                raise ValueError("duplicate event")
            events[row["event"]] = row
    except (ValueError, RecursionError) as error:
        return verdict("INCONCLUSIVE", str(error))

    required = EXPECTED[scenario] | {"operation_start", "end"}
    unexpected = set(events) - required
    if unexpected:
        return verdict("FAIL", "unexpected events: " + ", ".join(sorted(unexpected)))
    missing = required - set(events)
    if missing:
        return verdict("INCONCLUSIVE", "missing events: " + ", ".join(sorted(missing)))

    def ns(name):
        return events[name]["ns"]

    def data(name):
        return events[name]["data"]

    start, end = ns("operation_start"), ns("end")
    if any(not start <= item["ns"] <= end for item in events.values()):
        return verdict("FAIL", "event outside operation window")
    if any(bool(row["errno"]) != (name in ERROR_EVENTS) for name, row in events.items()):
        return verdict("FAIL", "event and error status disagree")
    if data("operation_start") != contract.request_value:
        return verdict("FAIL", "wrong request value")
    if scenario == "unavailable":
        return verdict("PASS", "attach failed without sending", operation_ns=ns("unavailable") - start)

    call = ns("call_start")
    terminal = "ok" if scenario == "normal" else "timeout"
    elapsed = ns(terminal) - call
    if not 0 <= elapsed <= contract.blocking_budget_ns:
        return verdict("FAIL", "blocking budget violated or timestamps reversed", call_ns=elapsed)

    if scenario == "normal":
        if not call <= ns("received") <= ns("reply_start") <= min(ns("ok"), ns("replied")):
            return verdict("FAIL", "invalid request/reply order")
        if any(data(name) != contract.request_value for name in ("ok", "received", "reply_start")):
            return verdict("FAIL", "echo differs from request")
        if ns("sample") != ns("ok") or data("sample") != ns("reply_start"):
            return verdict("FAIL", "sample evidence does not match reply")
        age = ns("ok") - data("sample")
        response = ns("ok") - start
        if response > contract.response_deadline_ns:
            return verdict("FAIL", "response deadline exceeded", call_ns=elapsed, response_ns=response)
        if age > contract.max_age_ns:
            return verdict("FAIL", "reply sample too old", call_ns=elapsed, age_ns=age)
        return verdict("PASS", "echo and timing checks satisfied", call_ns=elapsed, age_ns=age,
                       response_ns=response)

    if elapsed < contract.timeout_ns:
        return verdict("FAIL", "timeout before configured expiration", call_ns=elapsed)
    if scenario == "delayed_reply" and (
        not call <= ns("received") <= ns("timeout") <= ns("reply_start") <= ns("stale_reply")
        or ns("reply_start") - ns("received") < contract.reply_delay_ns
        or any(data(name) != contract.request_value for name in ("received", "reply_start"))
    ):
        return verdict("FAIL", "delayed-reply fault or stale reply was not demonstrated", call_ns=elapsed)
    if scenario == "timeout" and (
        ns("probe_start") < ns("timeout") or ns("queue_empty") - ns("probe_start") < contract.timeout_ns
    ):
        return verdict("FAIL", "queue probe was early or too short", call_ns=elapsed)
    return verdict("PASS", "expected timeout and scenario evidence observed", call_ns=elapsed)


def check_bundle(contract: Contract, bundle: dict) -> dict:
    def incomplete(reason):
        return {"result": "INCONCLUSIVE", "reason": reason}

    if not isinstance(bundle, dict) or bundle.get("contract_sha256") != contract.digest:
        return incomplete("missing or mismatched contract identity")
    origin = bundle.get("origin")
    if origin == "qnx-ssh":
        target = bundle.get("target")
        artifacts = bundle.get("binary_sha256")
        smoke = bundle.get("cxx_smoke")
        if (not isinstance(target, dict) or target.get("sysname") != "QNX"
                or not re.fullmatch(r"8\.0(?:\.[0-9]+)?", str(target.get("release", "")))
                or not target.get("uname")
                or not isinstance(artifacts, dict)
                or any(not re.fullmatch("[0-9a-f]{64}", str(artifacts.get(v, "")))
                       for v in (*VARIANTS, "ipc", "cxx-smoke"))):
            return incomplete("missing QNX 8.0 target metadata or binary identities")
        if (not isinstance(smoke, dict) or smoke.get("exit") != 0
                or smoke.get("stdout", "").strip() != "AEGIS_QNX_CXX_SMOKE_OK"
                or smoke.get("stderr", "").strip()):
            return incomplete("missing successful native C++ smoke evidence")
    elif origin != "host-fixture":
        return incomplete("unknown evidence origin")

    repeats = bundle.get("repeats")
    runs = bundle.get("runs")
    if type(repeats) is not int or not 1 <= repeats <= 1000 or not isinstance(runs, list):
        return incomplete("invalid run plan or missing run list")
    indexed = {}
    for row in runs:
        if not isinstance(row, dict) or type(row.get("repeat")) is not int:
            return incomplete("invalid run record")
        variant, scenario, repeat = row.get("variant"), row.get("scenario"), row["repeat"]
        if variant not in VARIANTS or scenario not in contract.scenarios or not 1 <= repeat <= repeats:
            return incomplete("unexpected run identity")
        key = variant, scenario, repeat
        if key in indexed:
            return incomplete("duplicate run identity")
        indexed[key] = row

    results = []
    summary = {}
    for variant in VARIANTS:
        summary[variant] = {}
        for scenario in contract.scenarios:
            group = []
            for repeat in range(1, repeats + 1):
                result = check_run(contract, variant, scenario, indexed.get((variant, scenario, repeat), {}))
                results.append({"variant": variant, "scenario": scenario, "repeat": repeat, **result})
                group.append(result)
            counts = {status: sum(row["result"] == status for row in group)
                      for status in ("PASS", "FAIL", "INCONCLUSIVE")}
            summary[variant][scenario] = {"counts": counts}
            for metric in ("call_ns", "response_ns", "age_ns", "operation_ns"):
                timings = [row[metric] for row in group if metric in row]
                if timings:
                    summary[variant][scenario][metric] = {
                        "n": len(timings), "min": min(timings), "median": statistics.median(timings),
                        "max": max(timings),
                    }
    outcomes = {row["result"] for row in results}
    regressions = [
        {"scenario": a["scenario"], "repeat": a["repeat"]}
        for a, b in zip(results[:len(results) // 2], results[len(results) // 2:])
        if a["result"] == "PASS" and b["result"] == "FAIL"
    ]
    return {
        "origin": origin,
        "result": "FAIL" if "FAIL" in outcomes else "INCONCLUSIVE" if "INCONCLUSIVE" in outcomes else "PASS",
        "summary": summary,
        "worker_failures_after_sync_pass": regressions,
        "runs": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contract", type=Path)
    parser.add_argument("evidence", type=Path)
    args = parser.parse_args()
    try:
        contract = load_contract(args.contract)
    except (OSError, ValueError) as error:
        parser.exit(2, f"{error}\n")
    try:
        report = check_bundle(contract, strict_json(args.evidence.read_text(encoding="utf-8")))
    except (OSError, ValueError, RecursionError) as error:
        report = {"result": "INCONCLUSIVE", "reason": str(error)}
    print(json.dumps(report, indent=2))
    raise SystemExit({"PASS": 0, "FAIL": 1, "INCONCLUSIVE": 2}[report["result"]])


if __name__ == "__main__":
    main()
