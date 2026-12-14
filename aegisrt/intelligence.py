"""Deterministic, evidence-constrained engineering intelligence for supported contracts."""
from __future__ import annotations

import copy
import itertools
import statistics
import re
from typing import Any

VARIANTS = ("system_sync", "system_worker")
SCENARIOS = ("normal", "incorrect_response")


def _map(items: list[dict], key: str) -> dict[str, dict]:
    return {item[key]: item for item in items if isinstance(item, dict) and isinstance(item.get(key), str)}


def _flatten(value: Any, prefix: str = "$") -> dict[str, Any]:
    if isinstance(value, dict):
        result = {}
        for key, child in value.items():
            result.update(_flatten(child, f"{prefix}.{key}"))
        return result
    if isinstance(value, list):
        return {f"{prefix}[{i}]": child for i, child in enumerate(value)}
    return {prefix: value}


def contract_impact(before: dict, after: dict, historical_run_ids: list[str] | None = None) -> dict:
    """Compare only the explicit v2 contract model; no whole-program inference."""
    changes: list[dict] = []
    for collection, key, label in (("services", "id", "service"), ("interfaces", "id", "interface"),
                                   ("dependencies", "interface_id", "dependency")):
        old, new = _map(before.get(collection, []), key), _map(after.get(collection, []), key)
        for ident in sorted(old.keys() - new.keys()):
            changes.append({"entity": label, "id": ident, "change": "removed", "classification": "behavioral",
                            "path": f"$.{collection}[{ident}]"})
        for ident in sorted(new.keys() - old.keys()):
            changes.append({"entity": label, "id": ident, "change": "added", "classification": "behavioral",
                            "path": f"$.{collection}[{ident}]"})
        for ident in sorted(old.keys() & new.keys()):
            a, b = _flatten(old[ident]), _flatten(new[ident])
            for path in sorted(a.keys() | b.keys()):
                if a.get(path) != b.get(path):
                    tail = path.split(".")[-1]
                    classification = ("verification" if ".verification" in path or collection == "verification"
                                      else "configuration" if tail in {"criticality", "role", "transport"}
                                      else "behavioral")
                    changes.append({"entity": label, "id": ident, "change": "modified",
                                    "classification": classification,
                                    "path": f"$.{collection}[{ident}]{path[1:]}",
                                    "before": a.get(path), "after": b.get(path)})
    if before.get("verification") != after.get("verification"):
        changes.append({"entity": "system", "id": after.get("system_id"), "change": "modified",
                        "classification": "verification", "path": "$.verification.scenarios",
                        "before": before.get("verification"), "after": after.get("verification")})
    artifacts = sorted({artifact for change in changes for artifact in (
        ["system.c", "plan.json", "system_sync", "system_worker"]
        if change["entity"] in {"interface", "dependency"} else ["plan.json"] if change["entity"] == "service" else [])})
    scenarios = sorted(set(before.get("verification", {}).get("scenarios", [])) ^
                       set(after.get("verification", {}).get("scenarios", [])))
    for change in changes:
        if change["entity"] == "interface" and change["path"].endswith(".verification"):
            scenarios = sorted(set(scenarios) | (set(change.get("before") or []) ^ set(change.get("after") or [])))
    return {"system_id": after.get("system_id"), "from_digest": before.get("_digest"),
            "to_digest": after.get("_digest"), "changes": changes,
            "summary": {kind: sum(c["classification"] == kind for c in changes)
                        for kind in ("configuration", "behavioral", "verification")},
            "affected_generated_artifacts": artifacts, "affected_verification_scenarios": scenarios,
            "historical_evidence": {"run_ids": historical_run_ids or [],
                                     "applies_to_new_digest": False if before.get("_digest") != after.get("_digest") else True,
                                     "reason": "evidence is bound to the immutable contract digest"}}


def _median(values: list[int | float]) -> float | int | None:
    return statistics.median(values) if values else None


def recommend(raw: dict, report: dict, plan: dict, objective: str | None = None,
              minimum_samples: int = 3) -> dict:
    applicable = {"system_id": plan.get("system_id"), "interface_id": plan.get("interface_id"),
                  "contract_digest": plan.get("system_sha256"), "run_id": raw.get("run_id")}
    reason = None
    if raw.get("origin") != "qnx-phase01":
        reason = "native QNX evidence provenance is required"
    elif raw.get("system_sha256") != plan.get("system_sha256") or raw.get("interface_id") != plan.get("interface_id"):
        reason = "raw evidence and generated plan identify different contracts"
    elif (raw.get("target", {}).get("sysname") != "QNX" or "x86_64" not in raw.get("target", {}).get("uname", "")
          or not re.fullmatch(r"8\.0(?:\.[0-9]+)?", str(raw.get("target", {}).get("release", "")))):
        reason = "target provenance is not QNX x86_64"
    elif any(not re.fullmatch(r"[0-9a-f]{64}", str(raw.get("binary_sha256", {}).get(v, ""))) for v in VARIANTS):
        reason = "both QNX implementation artifact hashes are required"
    elif report.get("target_provenance") != raw.get("target"):
        reason = "verification report target provenance does not match raw evidence"
    elif set(plan.get("variants", VARIANTS)) != set(VARIANTS) or set(plan.get("scenarios", SCENARIOS)) != set(SCENARIOS):
        reason = "both implementations and both supported verification scenarios are required"
    if reason:
        return {"outcome": "INCOMPATIBLE_COMPARISON", "applicable_contract": applicable,
                "reason": reason, "supporting_run_ids": [raw.get("run_id")] if raw.get("run_id") else [],
                "candidates": {}, "rejected_alternatives": [], "limitations": _limits()}
    repeats = raw.get("repeats")
    raw_rows = raw.get("runs")
    expected = ({(v, s, n) for v in VARIANTS for s in SCENARIOS for n in range(1, repeats + 1)}
                if type(repeats) is int and 1 <= repeats <= 20 else set())
    report_rows = report.get("scenario_results")
    raw_keys = {(r.get("variant"), r.get("scenario"), r.get("repeat"))
                for r in raw_rows or [] if isinstance(r, dict)}
    report_keys = {(r.get("variant"), r.get("scenario"), r.get("repeat"))
                   for r in report_rows or [] if isinstance(r, dict)}
    if (not expected or raw_keys != expected or report_keys != expected
            or len(raw_rows or []) != len(expected) or len(report_rows or []) != len(expected)):
        return {"outcome": "INSUFFICIENT_EVIDENCE", "applicable_contract": applicable,
                "reason": "complete raw and independent scenario matrices are required",
                "supporting_run_ids": [raw.get("run_id")] if raw.get("run_id") else [],
                "candidates": {}, "rejected_alternatives": [], "limitations": _limits()}
    if any(row.get("test_result") == "INCONCLUSIVE" or row.get("verdict") == "INCONCLUSIVE"
           for row in report_rows):
        return {"outcome": "INSUFFICIENT_EVIDENCE", "applicable_contract": applicable,
                "reason": "independent checker reported inconclusive scenario evidence",
                "supporting_run_ids": [raw.get("run_id")] if raw.get("run_id") else [],
                "candidates": {}, "rejected_alternatives": [], "limitations": _limits()}
    candidates = {}
    for variant in VARIANTS:
        rows = [row for row in report.get("scenario_results", []) if row.get("variant") == variant]
        normal = [row for row in rows if row.get("scenario") == "normal"]
        faults = [row for row in rows if row.get("scenario") == "incorrect_response"]
        metrics = {}
        for metric in ("blocking_ns", "response_ns", "age_ns"):
            vals = [r[metric] for r in normal if isinstance(r.get(metric), (int, float))]
            metrics[metric] = {"count": len(vals), "min": min(vals) if vals else None,
                               "median": _median(vals), "max": max(vals) if vals else None,
                               "range": max(vals) - min(vals) if vals else None}
        constraint_ok = all(r.get("verdict") == "PASS" and r.get("test_result") == "PASS" for r in normal)
        fault_ok = bool(faults) and all(r.get("test_result") == "PASS" for r in faults)
        enough = len(normal) >= minimum_samples and len(faults) >= minimum_samples
        candidates[variant] = {"eligible": constraint_ok and fault_ok and enough,
                               "contract_satisfied": constraint_ok, "incorrect_response_detected": fault_ok,
                               "sample_count": len(normal), "fault_sample_count": len(faults), "metrics": metrics,
                               "rejection_reasons": (["mandatory contract or independent verifier failed"] if not constraint_ok else []) +
                                   (["incorrect response was not detected in every sample"] if not fault_ok else []) +
                                   ([f"need at least {minimum_samples} normal and fault samples"] if not enough else [])}
    eligible = [v for v in VARIANTS if candidates[v]["eligible"]]
    if not all(candidates[v]["sample_count"] >= minimum_samples and
               candidates[v]["fault_sample_count"] >= minimum_samples for v in VARIANTS):
        outcome = "INSUFFICIENT_EVIDENCE"
    elif not eligible:
        outcome = "NO_CANDIDATE_SATISFIES_REQUIREMENTS"
    elif objective is None:
        outcome = "BOTH_CANDIDATES_ACCEPTABLE" if len(eligible) == 2 else "RECOMMENDED_WITHIN_OBSERVED_EVIDENCE"
    elif objective not in {"response_latency", "blocking_duration"}:
        outcome, reason = "INCOMPATIBLE_COMPARISON", "unsupported objective"
    elif len(eligible) == 1:
        outcome = "RECOMMENDED_WITHIN_OBSERVED_EVIDENCE"
    else:
        metric = "response_ns" if objective == "response_latency" else "blocking_ns"
        medians = {v: candidates[v]["metrics"][metric]["median"] for v in eligible}
        best = min(medians, key=medians.get)
        outcome = "RECOMMENDED_WITHIN_OBSERVED_EVIDENCE"
        candidates[best]["selected_for_objective"] = objective
    selected = next((v for v in eligible if candidates[v].get("selected_for_objective")), eligible[0] if len(eligible) == 1 else None)
    return {"outcome": outcome, "recommendation": selected, "objective": objective,
            "applicable_contract": applicable, "supporting_run_ids": [raw.get("run_id")],
            "candidates": candidates,
            "rejected_alternatives": [{"variant": v, "reasons": candidates[v]["rejection_reasons"]}
                                      for v in VARIANTS if not candidates[v]["eligible"]],
            "limitations": _limits()}


def compare_regression(base: dict, current: dict, threshold_percent: float = 20.0) -> dict:
    keys = ("system_id", "interface_id", "contract_schema_version", "interface_semantics",
            "service_semantics", "dependencies", "target_arch", "runtime_release",
            "build_config", "scenarios", "variants")
    missing = [key for key in keys if base.get("compatibility", {}).get(key) is None or
               current.get("compatibility", {}).get(key) is None]
    comparable_keys = tuple(key for key in keys if key not in {"scenarios", "variants"})
    mismatches = [key for key in comparable_keys if base.get("compatibility", {}).get(key) != current.get("compatibility", {}).get(key)]
    if missing:
        return {"outcome": "INCOMPATIBLE_COMPARISON", "reasons": [f"{key} metadata is missing" for key in missing],
                "baseline_run_id": base.get("run_id"), "current_run_id": current.get("run_id")}
    if mismatches:
        return {"outcome": "INCOMPATIBLE_COMPARISON", "reasons": [f"{key} differs or is missing" for key in mismatches],
                "baseline_run_id": base.get("run_id"), "current_run_id": current.get("run_id")}
    b, c = base["report"], current["report"]
    if not b.get("scenario_results") or not c.get("scenario_results"):
        return {"outcome": "INCOMPATIBLE_COMPARISON", "reasons": ["scenario report rows are unavailable"],
                "baseline_run_id": base.get("run_id"), "current_run_id": current.get("run_id")}
    index = lambda report: {(r.get("variant"), r.get("scenario"), r.get("repeat")): r
                            for r in report.get("scenario_results", [])}
    bi, ci = index(b), index(c)
    pairs = []
    for k in sorted(set(bi) | set(ci)):
        old, new = bi.get(k), ci.get(k)
        pairs.append({"variant": k[0], "scenario": k[1], "repeat": k[2],
                      "baseline": old.get("test_result") if old else "MISSING",
                      "current": new.get("test_result") if new else "MISSING",
                      "contract_verdict_baseline": old.get("verdict") if old else "MISSING",
                      "contract_verdict_current": new.get("verdict") if new else "MISSING",
                      "change": "new_verification_failure" if old and new and old.get("test_result") == "PASS" and new.get("test_result") == "FAIL" else
                                "previous_failure_not_reproduced" if old and new and old.get("test_result") == "FAIL" and new.get("test_result") == "PASS" else
                                "missing_evidence" if not old or not new else "unchanged"})
    timing = {}
    for variant in VARIANTS:
        for metric in ("blocking_ns", "response_ns", "age_ns"):
            x = [r[metric] for r in b.get("scenario_results", []) if r.get("variant") == variant and r.get("scenario") == "normal" and metric in r]
            y = [r[metric] for r in c.get("scenario_results", []) if r.get("variant") == variant and r.get("scenario") == "normal" and metric in r]
            old, new = _median(x), _median(y)
            delta = ((new-old)/old*100) if old else None
            timing[f"{variant}.{metric}"] = {"baseline_median": old, "current_median": new,
                                               "change_percent": delta,
                                               "threshold_exceeded": bool(delta is not None and delta > threshold_percent)}
    def matrix_complete(record, indexed):
        selection = record.get("compatibility", {})
        repeats = selection.get("repeats")
        scenarios, variants = selection.get("scenarios", []), selection.get("variants", [])
        if type(repeats) is not int or repeats < 1 or not scenarios or not variants:
            return False, None
        expected = {(v, s, n) for v in variants for s in scenarios for n in range(1, repeats + 1)}
        return set(indexed) == expected, len(expected)
    base_complete, base_expected = matrix_complete(base, bi)
    current_complete, current_expected = matrix_complete(current, ci)
    base_sel, current_sel = base["compatibility"], current["compatibility"]
    return {"outcome": "COMPARED", "baseline_run_id": base.get("run_id"), "current_run_id": current.get("run_id"),
            "compatibility": base["compatibility"], "scenario_changes": pairs, "timing": timing,
            "coverage": {"baseline_rows": len(bi), "current_rows": len(ci),
                         "baseline_expected_rows": base_expected, "current_expected_rows": current_expected,
                         "baseline_matrix_complete": base_complete, "current_matrix_complete": current_complete,
                         "complete": base_complete and current_complete and set(bi) == set(ci)},
            "selection_delta": {"baseline_only_scenarios": sorted(set(base_sel["scenarios"]) - set(current_sel["scenarios"])),
                                "current_only_scenarios": sorted(set(current_sel["scenarios"]) - set(base_sel["scenarios"])),
                                "baseline_only_variants": sorted(set(base_sel["variants"]) - set(current_sel["variants"])),
                                "current_only_variants": sorted(set(current_sel["variants"]) - set(base_sel["variants"]))},
            "evidence_status": "COMPLETE" if base_complete and current_complete else "PARTIAL",
            "threshold_percent": threshold_percent,
            "limitations": ["Observed timing deltas are descriptive and are not statistical significance claims."]}


def traceability(system: dict, digest: str, runs: list[dict], plans: dict[str, dict], reports: dict[str, dict]) -> dict:
    rows = []
    for collection, key in (("services", "id"), ("interfaces", "id"), ("dependencies", "interface_id")):
        for item in system.get(collection, []):
            ident = item[key]
            rid = f"REQ:{system.get('system_id')}:{collection}:{ident}"
            related_interfaces = {ident} if collection in {"interfaces", "dependencies"} else {
                i["id"] for i in system.get("interfaces", [])
                if ident in {i.get("caller_service"), i.get("server_service")}}
            linked = [r for r in runs if r.get("system_digest") == digest and
                      r.get("interface_id") in related_interfaces]
            linked_ids = [r["run_id"] for r in linked]
            generated = sorted({name for run_id in linked_ids for name in ("system.c", "plan.json", "system_sync", "system_worker")
                                if plans.get(run_id, {}).get("artifacts", {}).get(name)})
            scenario_ids = sorted({scenario for run_id in linked_ids for scenario in plans.get(run_id, {}).get("scenarios", [])})
            verdicts = {run_id: reports.get(run_id, {}).get("result", "UNTESTED") for run_id in linked_ids}
            supported_reports = [reports.get(run_id, {}).get("result", "UNTESTED") for run_id in linked_ids]
            evidence_status = ("UNTESTED" if not linked_ids else "FAILED" if "FAIL" in supported_reports else
                               "INCONCLUSIVE" if any(v in {"INCONCLUSIVE", "BLOCKED", "UNTESTED"} for v in supported_reports) else
                               "VERIFIED" if all(v == "PASS" for v in supported_reports) else "PARTIAL")
            requirement_status = "SUPPORTED_UNTESTED" if evidence_status == "UNTESTED" else f"SUPPORTED_{evidence_status}"
            rows.append({"requirement_id": rid, "contract_path": f"$.{collection}[{ident}]", "digest": digest,
                         "generated_artifacts": generated, "scenario_ids": scenario_ids,
                         "native_run_ids": linked_ids, "independent_verdicts": verdicts,
                         "counterexample_run_ids": [r["run_id"] for r in linked if r.get("counterexample_path")],
                         "recommendation_run_ids": [run_id for run_id in linked_ids
                                                    if reports.get(run_id, {}).get("_recommendation_outcome") in
                                                    {"RECOMMENDED_WITHIN_OBSERVED_EVIDENCE", "BOTH_CANDIDATES_ACCEPTABLE"}],
                         "support_status": "SUPPORTED" if collection in {"services", "interfaces", "dependencies"} else "UNSUPPORTED",
                         "evidence_status": evidence_status, "status": requirement_status})
    recommendations = {run_id: {"outcome": report.get("_recommendation_outcome"),
                                "recommendation": report.get("_recommendation")}
                       for run_id, report in reports.items() if report.get("_recommendation_outcome")}
    return {"system_id": system.get("system_id"), "digest": digest, "requirements": rows,
            "recommendations": recommendations,
            "untested_requirement_ids": [row["requirement_id"] for row in rows if row["evidence_status"] == "UNTESTED"],
            "unsupported_requirements": [
                {"requirement_id": "UNSUPPORTED:transport:non_qnx_sync_msg", "status": "UNSUPPORTED"},
                {"requirement_id": "UNSUPPORTED:message:non_u32_echo", "status": "UNSUPPORTED"},
                {"requirement_id": "UNSUPPORTED:ipc:asynchronous", "status": "UNSUPPORTED"},
                {"requirement_id": "UNSUPPORTED:verification:undeclared_scenario", "status": "UNSUPPORTED"},
                {"requirement_id": "UNSUPPORTED:policy:retry_or_fallback", "status": "UNSUPPORTED"}],
            "limitations": ["Traceability covers the supported v2 contract entities and available local run records."]}


def explore(system: dict, interface_id: str, bounds: dict, parse) -> dict:
    """Bounded deterministic Cartesian exploration; candidates are analyzed, never auto-executed."""
    allowed = {"blocking_budget_ms", "response_deadline_ms", "max_age_ms", "variants", "scenarios"}
    if set(bounds) - allowed or any(not isinstance(v, list) or not 1 <= len(v) <= 4 for v in bounds.values()):
        raise ValueError("bounds accept 1–4 values for supported timing, variant, or scenario fields")
    for key, values in bounds.items():
        if key in {"variants", "scenarios"}:
            choices = set(VARIANTS if key == "variants" else SCENARIOS)
            if any(not isinstance(value, str) or value not in choices for value in values):
                raise ValueError(f"{key} contains an unsupported value")
        elif any(type(value) is not int or not 1 <= value <= 5000 for value in values):
            raise ValueError("timing bounds must be integer milliseconds from 1 through 5000")
    product = list(itertools.product(*(bounds.get(k, [None]) for k in sorted(bounds))))
    if len(product) > 12:
        raise ValueError("exploration is limited to 12 candidates")
    candidates = []
    for values in product:
        candidate = copy.deepcopy(system)
        iface = next((i for i in candidate["interfaces"] if i["id"] == interface_id), None)
        if not iface:
            raise ValueError("interface not found")
        config = dict(zip(sorted(bounds), values))
        for field, value in config.items():
            if field in {"variants", "scenarios"}:
                continue
            iface["timing"][field] = value
        spec, diagnostics = parse(__import__("json").dumps(candidate))
        candidates.append({"configuration": config,
                           "result": "VALIDATED_NOT_EXECUTED" if spec else "ANALYTICALLY_REJECTED",
                           "contract_digest": spec.digest if spec else None,
                           "rejection_reasons": [] if spec else [d.message for d in diagnostics]})
    return {"interface_id": interface_id, "candidate_count": len(candidates), "candidates": candidates,
            "ranking": None, "ranking_reason": "No QNX measurements exist for unexecuted candidates; metrics are not invented.",
            "execution_policy": "Candidates are not executed automatically; native run submission is a separate bounded action."}


def _limits() -> list[str]:
    return ["QNX VirtualBox observations are not physical hard real-time guarantees.",
            "Recommendations apply only to this contract digest, target metadata, and observed samples.",
            "Timing summaries are descriptive; no statistical significance is claimed."]
