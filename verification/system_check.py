"""Independently check native Phase 01 system runs and derive comparison/counterexample data."""
import argparse
import json
import re
import statistics
from pathlib import Path

from compiler.contract import strict_json

EVENT_FIELDS = {"contract", "system", "interface", "scenario", "role", "event", "event_id",
                "ns", "data", "errno", "pid"}
VARIANTS = ("system_sync", "system_worker")
SCENARIOS = ("normal", "incorrect_response")


def evaluate(raw: dict, plan: dict) -> dict:
    def inconclusive(reason):
        return {"result": "INCONCLUSIVE", "reason": reason}

    target = raw.get("target", {})
    hashes = raw.get("binary_sha256", {})
    if (raw.get("origin") != "qnx-phase01" or target.get("sysname") != "QNX"
            or not re.fullmatch(r"8\.0(?:\.[0-9]+)?", str(target.get("release", "")))
            or "x86_64" not in str(target.get("uname", ""))
            or raw.get("system_sha256") != plan.get("system_sha256")
            or raw.get("interface_id") != plan.get("interface_id")
            or any(not re.fullmatch(r"[0-9a-f]{64}", str(hashes.get(name, ""))) for name in VARIANTS)):
        return inconclusive("missing QNX 8.0 x86_64 provenance, system identity or executable hashes")
    repeats = raw.get("repeats")
    if type(repeats) is not int or not 1 <= repeats <= 20:
        return inconclusive("invalid repeat plan")
    rows = raw.get("runs")
    if not isinstance(rows, list):
        return inconclusive("missing native run list")
    scenarios = plan.get("scenarios", list(SCENARIOS))
    if (not isinstance(scenarios, list) or not scenarios
            or any(not isinstance(scenario, str) or scenario not in SCENARIOS for scenario in scenarios)
            or len(set(scenarios)) != len(scenarios)):
        return inconclusive("selected scenario set is invalid")
    variants = plan.get("variants", list(VARIANTS))
    if (not isinstance(variants, list) or not variants
            or any(not isinstance(variant, str) or variant not in VARIANTS for variant in variants)
            or len(set(variants)) != len(variants)):
        return inconclusive("selected implementation set is invalid")
    indexed = {}
    for row in rows:
        if not isinstance(row, dict):
            return inconclusive("invalid run record")
        key = row.get("variant"), row.get("scenario"), row.get("repeat")
        if (key[0] not in variants or key[1] not in scenarios or type(key[2]) is not int
                or not 1 <= key[2] <= repeats or key in indexed):
            return inconclusive("unexpected or duplicate run identity")
        indexed[key] = row
    expected = {(v, s, n) for v in variants for s in scenarios for n in range(1, repeats + 1)}
    if set(indexed) != expected:
        return inconclusive("native run matrix is incomplete")
    timing = plan.get("timing_ns", {})
    if any(type(timing.get(name)) is not int or timing[name] <= 0
           for name in ("blocking_budget", "response_deadline", "max_age")):
        return inconclusive("generated timing requirements are missing")

    result_rows = []
    parsed = {}
    for key in sorted(expected, key=lambda k: (k[2], k[1], k[0])):
        variant, scenario, repeat = key
        run = indexed[key]
        if type(run.get("exit")) is not int or not isinstance(run.get("stdout"), str) or not isinstance(run.get("stderr"), str):
            result_rows.append({"variant": variant, "scenario": scenario, "repeat": repeat,
                                "verdict": "INCONCLUSIVE", "reason": "missing process evidence"})
            continue
        if run["stderr"].strip():
            result_rows.append({"variant": variant, "scenario": scenario, "repeat": repeat,
                                "verdict": "INCONCLUSIVE", "reason": "unexpected process diagnostics"})
            continue
        events = []
        try:
            for line in run["stdout"].splitlines():
                item = strict_json(line)
                if not isinstance(item, dict) or set(item) != EVENT_FIELDS:
                    raise ValueError("event fields are invalid")
                if ((item["contract"], item["system"], item["interface"], item["scenario"])
                        != (plan["system_sha256"], plan["system_id"], plan["interface_id"], scenario)):
                    raise ValueError("event identity does not match generated contract")
                if (item["role"] not in {"server", "client"}
                        or not re.fullmatch(r"[1-9][0-9]*-[1-9][0-9]*", str(item["event_id"]))
                        or type(item["ns"]) is not int
                        or type(item["data"]) is not int or type(item["errno"]) is not int
                        or type(item["pid"]) is not int or item["pid"] <= 0
                        or item["ns"] < 0 or item["data"] < 0 or item["errno"] < 0):
                    raise ValueError("event types or ranges are invalid")
                events.append(item)
        except (ValueError, RecursionError) as error:
            result_rows.append({"variant": variant, "scenario": scenario, "repeat": repeat,
                                "verdict": "INCONCLUSIVE", "reason": str(error)})
            continue
        parsed[key] = events
        named = {(item["role"], item["event"]): item for item in events}
        names = [(item["role"], item["event"]) for item in events]
        if len(named) != len(names) or len({item["event_id"] for item in events}) != len(events):
            reason = "duplicate event identifier"
            verdict, harness = "INCONCLUSIVE", "INCONCLUSIVE"
        else:
            needed = {("client", name) for name in ("operation_start", "call_start", "response_received",
                                                       "measurement_blocking_ns", "measurement_response_ns",
                                                       "measurement_age_ns", "end")}
            needed |= {("server", name) for name in ("received", "reply_start", "replied")}
            if scenario == "normal":
                needed.add(("client", "contract_pass"))
            else:
                needed.add(("client", "incorrect_response_detected"))
            missing = needed - set(named)
            if missing:
                verdict, harness = "INCONCLUSIVE", "INCONCLUSIVE"
                reason = "missing events: " + ", ".join(f"{role}.{name}" for role, name in sorted(missing))
            else:
                operation, call = named[("client", "operation_start")], named[("client", "call_start")]
                received = named[("server", "received")]
                reply = named[("server", "reply_start")]
                response = named[("client", "response_received")]
                end = named[("client", "end")]
                pids = {item["pid"] for item in events}
                if (len(pids) != 2 or named[("client", "contract_pass")]["data"] != 42
                        if scenario == "normal" else len(pids) != 2):
                    verdict, harness, reason = "FAIL", "FAIL", "cross-process relationship or expected event failed"
                elif not (operation["ns"] <= call["ns"] <= received["ns"] <= reply["ns"]
                          <= response["ns"] <= end["ns"]):
                    verdict, harness, reason = "FAIL", "FAIL", "event order or operation window is invalid"
                elif (received["data"] != 42 or reply["data"] != response["data"]
                      or response["errno"] != 0):
                    verdict, harness, reason = "FAIL", "FAIL", "request/reply trace is inconsistent"
                elif scenario == "normal" and run["exit"] == 0:
                    measured = {name: named[("client", f"measurement_{name}_ns")]["data"]
                                for name in ("blocking", "response", "age")}
                    limits = {"blocking": timing["blocking_budget"],
                              "response": timing["response_deadline"], "age": timing["max_age"]}
                    if any(measured[name] > limits[name] for name in limits):
                        verdict, harness, reason = "FAIL", "FAIL", "measured timing requirement exceeded"
                    else:
                        verdict, harness, reason = "PASS", "PASS", "response and runtime contract checks passed"
                elif (scenario == "incorrect_response" and run["exit"] == 0
                      and reply["data"] != 42 and response["data"] == reply["data"]
                      and named[("client", "incorrect_response_detected")]["data"] == response["data"]):
                    verdict, harness, reason = "FAIL", "PASS", "intentional response violation detected from target evidence"
                else:
                    verdict, harness, reason = "INCONCLUSIVE", "FAIL", f"unexpected process exit or scenario result: {run['exit']}"
        measurements = {}
        for metric in ("blocking", "response", "age"):
            entry = named.get(("client", f"measurement_{metric}_ns"))
            if entry:
                measurements[f"{metric}_ns"] = entry["data"]
        result_rows.append({"variant": variant, "scenario": scenario, "repeat": repeat,
                            "verdict": verdict, "test_result": harness, "reason": reason,
                            **measurements})

    test_outcomes = [row["test_result"] for row in result_rows]
    complete = all(value == "PASS" for value in test_outcomes)
    comparison = {}
    for variant in VARIANTS:
        comparison[variant] = {}
        normal = [row for row in result_rows if row["variant"] == variant and row["scenario"] == "normal"]
        for metric in ("blocking_ns", "response_ns", "age_ns"):
            values = [row[metric] for row in normal if metric in row]
            comparison[variant][metric] = ({"count": len(values), "min": min(values),
                                            "median": statistics.median(values), "max": max(values)}
                                           if values else {"count": 0, "min": None, "median": None, "max": None})
        comparison[variant]["normal_passes"] = sum(row["test_result"] == "PASS" for row in normal)
        comparison[variant]["fault_detected"] = sum(row["scenario"] == "incorrect_response" and
                                                      row["test_result"] == "PASS"
                                                      for row in result_rows if row["variant"] == variant)

    counterexample = None
    fault_key = next((key for key in sorted(parsed) if key[1] == "incorrect_response"), None)
    if fault_key:
        evidence = parsed[fault_key]
        selected = [item for item in evidence if item["event"] in
                    {"received", "reply_start", "response_received", "incorrect_response_detected"}]
        observed = next((item["data"] for item in selected if item["event"] == "response_received"), None)
        counterexample = {
            "format": "aegis-counterexample-v1",
            "system_id": plan["system_id"],
            "system_sha256": plan["system_sha256"],
            "original_run_id": raw.get("run_id"),
            "interface_id": plan["interface_id"],
            "scenario": "incorrect_response",
            "expected": {"response_value": 42, "behavior": "echo request"},
            "observed": {"response_value": observed, "behavior": "server returned a corrupted value"},
            "target": target,
            "variant": fault_key[0],
            "binary_sha256": hashes[fault_key[0]],
            "events": selected,
            "reproduction": f"run {fault_key[0]} incorrect_response on qnx-lab using run {raw.get('run_id')}",
            "reproduction_configuration": {"target": "qnx-lab", "scenario": "incorrect_response",
                                           "variant": fault_key[0], "repeats": repeats},
            "minimization": "not implemented; this artifact preserves the original native trace",
        }
    return {"result": "PASS" if complete else "FAIL" if "FAIL" in test_outcomes else "INCONCLUSIVE",
            "target_provenance": target, "evidence_complete": complete,
            "scenario_results": result_rows, "comparison": comparison,
            "counterexample": counterexample,
            "limitations": ["QNX VirtualBox measurements are not physical hard real-time guarantees",
                            "comparison records timing only; resource utilization was not instrumented"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generated", type=Path)
    parser.add_argument("raw", type=Path)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--counterexample", type=Path, required=True)
    args = parser.parse_args()
    plan = strict_json((args.generated / "plan.json").read_text(encoding="utf-8"))
    raw = strict_json(args.raw.read_text(encoding="utf-8"))
    report = evaluate(raw, plan)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.counterexample.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if report["counterexample"]:
        args.counterexample.write_text(json.dumps(report["counterexample"], indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    raise SystemExit({"PASS": 0, "FAIL": 1, "INCONCLUSIVE": 2}[report["result"]])


if __name__ == "__main__":
    main()
