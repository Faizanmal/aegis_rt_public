import unittest

from aegisrt.intelligence import compare_regression, contract_impact, explore, recommend
from compiler.system import parse_system
from compiler.contract import strict_json
from pathlib import Path
import json


ROOT = Path(__file__).resolve().parents[1]


def sample_runs():
    rows = []
    for variant in ("system_sync", "system_worker"):
        for repeat in range(1, 4):
            rows.append({"variant": variant, "scenario": "normal", "repeat": repeat,
                         "verdict": "PASS", "test_result": "PASS", "blocking_ns": 10 * repeat,
                         "response_ns": 20 * repeat, "age_ns": 5 * repeat})
            rows.append({"variant": variant, "scenario": "incorrect_response", "repeat": repeat,
                         "verdict": "FAIL", "test_result": "PASS"})
    return rows


def sample_raw_runs():
    return [{"variant": v, "scenario": s, "repeat": n, "exit": 0, "stdout": "", "stderr": ""}
            for v in ("system_sync", "system_worker")
            for s in ("normal", "incorrect_response") for n in range(1, 4)]


class Phase03IntelligenceTests(unittest.TestCase):
    def setUp(self):
        self.system = strict_json((ROOT / "examples/industrial_control/system.json").read_text(encoding="utf-8"))

    def test_impact_classifies_timing_and_verification(self):
        changed = json.loads(json.dumps(self.system))
        changed["interfaces"][0]["timing"]["response_deadline_ms"] += 2
        changed["interfaces"][0]["verification"] = ["normal"]
        before = {**self.system, "_digest": "a" * 64}
        after = {**changed, "_digest": "b" * 64}
        result = contract_impact(before, after, ["run1"])
        self.assertTrue(any(c["path"].endswith("response_deadline_ms") and c["classification"] == "behavioral" for c in result["changes"]))
        self.assertTrue(any(c["classification"] == "verification" for c in result["changes"]))
        self.assertFalse(result["historical_evidence"]["applies_to_new_digest"])

    def test_recommendation_requires_three_verified_samples_per_variant(self):
        raw = {"origin": "qnx-phase01", "run_id": "r1", "system_sha256": "a" * 64,
               "interface_id": "i1", "target": {"sysname": "QNX", "release": "8.0.0", "uname": "QNX x86_64"},
               "binary_sha256": {v: "b" * 64 for v in ("system_sync", "system_worker")},
               "repeats": 3, "runs": sample_raw_runs()}
        plan = {"system_id": "sys", "system_sha256": "a" * 64, "interface_id": "i1",
                "variants": ["system_sync", "system_worker"], "scenarios": ["normal", "incorrect_response"]}
        report = {"evidence_complete": True, "target_provenance": raw["target"], "scenario_results": sample_runs()}
        result = recommend(raw, report, plan, "response_latency")
        self.assertEqual(result["outcome"], "RECOMMENDED_WITHIN_OBSERVED_EVIDENCE")
        short = dict(report, scenario_results=sample_runs()[:4])
        self.assertIn(recommend(raw, short, plan)["outcome"], {"INSUFFICIENT_EVIDENCE", "NO_CANDIDATE_SATISFIES_REQUIREMENTS"})

    def test_recommendation_never_selects_contract_failure(self):
        raw = {"origin": "qnx-phase01", "run_id": "r1", "system_sha256": "a" * 64,
               "interface_id": "i1", "target": {"sysname": "QNX", "release": "8.0.0", "uname": "QNX x86_64"},
               "binary_sha256": {v: "b" * 64 for v in ("system_sync", "system_worker")},
               "repeats": 3, "runs": sample_raw_runs()}
        report = {"evidence_complete": True, "target_provenance": raw["target"], "scenario_results": sample_runs()}
        report["scenario_results"][0]["verdict"] = "FAIL"
        plan = {"system_id": "sys", "system_sha256": "a" * 64, "interface_id": "i1",
                "variants": ["system_sync", "system_worker"], "scenarios": ["normal", "incorrect_response"]}
        result = recommend(raw, report, plan, "response_latency")
        self.assertNotEqual(result.get("recommendation"), "system_sync")

    def test_complete_failed_matrix_yields_no_eligible_candidate(self):
        raw = {"origin": "qnx-phase01", "run_id": "r1", "system_sha256": "a" * 64,
               "interface_id": "i1", "target": {"sysname": "QNX", "release": "8.0.0", "uname": "QNX x86_64"},
               "binary_sha256": {v: "b" * 64 for v in ("system_sync", "system_worker")},
               "repeats": 3, "runs": sample_raw_runs()}
        rows = sample_runs()
        for row in rows:
            if row["scenario"] == "normal":
                row.update(verdict="FAIL", test_result="FAIL")
        report = {"evidence_complete": False, "target_provenance": raw["target"], "scenario_results": rows}
        plan = {"system_id": "sys", "system_sha256": "a" * 64, "interface_id": "i1",
                "variants": ["system_sync", "system_worker"], "scenarios": ["normal", "incorrect_response"]}
        self.assertEqual(recommend(raw, report, plan)["outcome"], "NO_CANDIDATE_SATISFIES_REQUIREMENTS")

    def test_regression_rejects_missing_compatibility(self):
        result = compare_regression({"run_id": "a", "compatibility": {}}, {"run_id": "b", "compatibility": {}})
        self.assertEqual(result["outcome"], "INCOMPATIBLE_COMPARISON")

    def test_regression_flags_new_failure_even_when_current_run_fails(self):
        compatibility = {"system_id": "sys", "interface_id": "i1", "contract_schema_version": 2,
                         "interface_semantics": ["qnx_sync_msg", "u32"], "target_arch": "x86_64",
                         "service_semantics": [("a", "sensor", "critical")], "dependencies": [("a", "b", "i1")],
                         "runtime_release": "8.0.0", "build_config": {"system_sync": ["qcc"]},
                         "scenarios": ["normal", "incorrect_response"],
                         "variants": ["system_sync", "system_worker"], "repeats": 3}
        baseline_rows = sample_runs()
        current_rows = sample_runs()
        current_rows[0].update(verdict="FAIL", test_result="FAIL")
        baseline = {"run_id": "a", "compatibility": compatibility,
                    "report": {"evidence_complete": True, "scenario_results": baseline_rows}}
        current = {"run_id": "b", "compatibility": compatibility,
                   "report": {"evidence_complete": False, "scenario_results": current_rows}}
        result = compare_regression(baseline, current)
        self.assertEqual(result["outcome"], "COMPARED")
        self.assertTrue(result["coverage"]["complete"])
        self.assertIn("new_verification_failure", {row["change"] for row in result["scenario_changes"]})

    def test_regression_exposes_reduced_scenario_coverage(self):
        compatibility = {"system_id": "sys", "interface_id": "i1", "contract_schema_version": 2,
                         "interface_semantics": ["qnx_sync_msg", "u32"], "target_arch": "x86_64",
                         "service_semantics": [("a", "sensor", "critical")], "dependencies": [("a", "b", "i1")],
                         "runtime_release": "8.0.0", "build_config": {"system_sync": ["qcc"]},
                         "scenarios": ["normal", "incorrect_response"],
                         "variants": ["system_sync", "system_worker"], "repeats": 3}
        current_compat = {**compatibility, "scenarios": ["normal"]}
        baseline_rows, current_rows = sample_runs(), [row for row in sample_runs() if row["scenario"] == "normal"]
        baseline = {"run_id": "a", "compatibility": compatibility,
                    "report": {"scenario_results": baseline_rows}}
        current = {"run_id": "b", "compatibility": current_compat,
                   "report": {"scenario_results": current_rows}}
        result = compare_regression(baseline, current)
        self.assertEqual(result["outcome"], "COMPARED")
        self.assertFalse(result["coverage"]["complete"])
        self.assertEqual(result["selection_delta"]["baseline_only_scenarios"], ["incorrect_response"])

    def test_exploration_is_bounded_and_validates_contract(self):
        result = explore(self.system, self.system["interfaces"][0]["id"],
                         {"response_deadline_ms": [10, 20]}, parse_system)
        self.assertEqual(result["candidate_count"], 2)
        self.assertTrue(all(c["result"] == "VALIDATED_NOT_EXECUTED" for c in result["candidates"]))
        with self.assertRaises(ValueError):
            explore(self.system, self.system["interfaces"][0]["id"], {"response_deadline_ms": list(range(1, 14))}, parse_system)


if __name__ == "__main__":
    unittest.main()
