import json
import io
import os
import unittest
import uuid
from concurrent.futures import Future
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from unittest.mock import patch

from aegisrt import api
from aegisrt.api import app
from aegisrt.paths import confined
from compiler.system import parse_system
from compiler.system_generate import generate_system

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "industrial_control" / "system.json"


class Phase01Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._original_state_dir = os.environ.get("AEGIS_STATE_DIR")

    @classmethod
    def tearDownClass(cls):
        if cls._original_state_dir is None:
            os.environ.pop("AEGIS_STATE_DIR", None)
        else:
            os.environ["AEGIS_STATE_DIR"] = cls._original_state_dir

    def setUp(self):
        self._temporary_state = TemporaryDirectory(prefix="aegis-test-state-")
        os.environ["AEGIS_STATE_DIR"] = self._temporary_state.name
        api.store.initialize()
        self.raw = json.loads(EXAMPLE.read_text(encoding="utf-8"))

    def tearDown(self):
        self._temporary_state.cleanup()
        if self._original_state_dir is None:
            os.environ.pop("AEGIS_STATE_DIR", None)
        else:
            os.environ["AEGIS_STATE_DIR"] = self._original_state_dir

    def test_typed_ir_and_architecture_hazard(self):
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertIsNotNone(spec)
        self.assertEqual((len(spec.services), len(spec.interfaces)), (4, 2))
        self.assertEqual(spec.digest, parse_system(spec.canonical_json)[0].digest)
        self.assertEqual(sum(d.code == "critical_to_noncritical_blocking" for d in diagnostics), 2)

    def test_rejects_unsupported_transport(self):
        self.raw["interfaces"][0]["transport"] = "tcp"
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertIsNone(spec)
        self.assertIn("unsupported_transport", {d.code for d in diagnostics})
        self.assertTrue(any(d.severity == "error" for d in diagnostics))

    def test_schema_count_limit(self):
        self.raw["services"] *= 9
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertIsNone(spec)
        self.assertIn("schema_violation", {d.code for d in diagnostics})

    def test_sync_cycle_is_diagnostic(self):
        interface = dict(self.raw["interfaces"][0])
        interface.update(id="sensor_control", caller_service="sensor_acquisition",
                         server_service="control")
        dependency = {"caller_service": "sensor_acquisition", "server_service": "control",
                      "interface_id": "sensor_control"}
        self.raw["interfaces"].append(interface)
        self.raw["dependencies"].append(dependency)
        self.raw["interfaces"][1]["verification"] = ["normal", "incorrect_response"]
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertIsNotNone(spec)
        self.assertIn("synchronous_dependency_cycle", {d.code for d in diagnostics})

    def test_generated_output_is_deterministic_and_confined(self):
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertFalse(any(d.severity == "error" for d in diagnostics))
        systems_root = ROOT / "build" / "systems"
        systems_root.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=systems_root) as temp:
            first = Path(temp) / "first"
            second = Path(temp) / "second"
            generate_system(spec, "control_sensor_sample", first)
            generate_system(spec, "control_sensor_sample", second)
            self.assertEqual((first / "system.c").read_bytes(), (second / "system.c").read_bytes())
            self.assertEqual((first / "plan.json").read_bytes(), (second / "plan.json").read_bytes())
        with self.assertRaises(ValueError):
            confined(ROOT / "outside", ROOT / "build" / "systems")

    def test_api_is_local_workflow_and_target_is_restricted(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        self.assertEqual(client.get("/v1/health").status_code, 200)
        response = client.post("/v1/specifications/industrial_demo/runs",
                               json={"interface_id": "control_sensor_sample", "target": "other"})
        self.assertEqual(response.status_code, 422)
        response = client.post("/v1/specifications", json={"specification": self.raw})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["result"], "PASS")
        self.assertEqual(client.post("/v1/specifications/industrial_demo/analyze").status_code, 200)
        too_large = client.post("/v1/specifications", content=b" " * 1_048_577,
                                headers={"content-type": "application/json"})
        self.assertEqual(too_large.status_code, 413)

    def test_phase03_impact_traceability_and_bounded_exploration_routes(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        candidate = json.loads(json.dumps(self.raw))
        candidate["system_id"] = f"test_explore_{uuid.uuid4().hex[:8]}"
        candidate["interfaces"][0]["timing"]["response_deadline_ms"] = int(uuid.uuid4().hex[:4], 16) % 199 + 1
        saved = client.post("/v1/specifications", json={"specification": candidate}).json()
        digest = saved["system_sha256"]
        system_id = candidate["system_id"]
        impact = client.get(f"/v1/specifications/{system_id}/impact?from_digest={digest}&to_digest={digest}")
        self.assertEqual(impact.status_code, 200)
        self.assertEqual(impact.json()["changes"], [])
        generated = client.post(f"/v1/specifications/{system_id}/generate",
                                json={"interface_id": "control_sensor_sample"})
        self.assertEqual(generated.status_code, 200)
        missing_build = client.get(f"/v1/specifications/{system_id}/artifacts/control_sensor_sample/build-report.json")
        self.assertEqual(missing_build.status_code, 404)
        trace = client.get(f"/v1/specifications/{system_id}/traceability?digest={digest}")
        self.assertEqual(trace.status_code, 200)
        self.assertGreaterEqual(len(trace.json()["requirements"]), 1)
        self.assertTrue(trace.json()["untested_requirement_ids"])
        self.assertTrue(all(row["status"] == "SUPPORTED_UNTESTED" for row in trace.json()["requirements"]))
        self.assertTrue(all(row["status"] == "UNSUPPORTED" for row in trace.json()["unsupported_requirements"]))
        explore = client.post(f"/v1/specifications/{system_id}/explore", json={
            "interface_id": "control_sensor_sample", "bounds": {"response_deadline_ms": [10, 20]}})
        self.assertEqual(explore.status_code, 200)
        self.assertEqual(explore.json()["candidate_count"], 2)
        too_many = client.post(f"/v1/specifications/{system_id}/explore", json={
            "interface_id": "control_sensor_sample", "bounds": {"response_deadline_ms": list(range(1, 14))}})
        self.assertEqual(too_many.status_code, 422)

    def test_example_project_history_and_run_paths_are_confined(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        loaded = client.post("/v1/examples/industrial_control/load")
        self.assertEqual(loaded.status_code, 200)
        projects = client.get("/v1/specifications").json()["projects"]
        self.assertIn("industrial_demo", {item["system_id"] for item in projects})
        versions = client.get("/v1/specifications/industrial_demo/versions").json()["versions"]
        self.assertGreaterEqual(len(versions), 1)
        body = {"interface_id": "control_sensor_sample", "repeats": 1,
                "request_key": uuid.uuid4().hex}
        with patch.object(api._executor, "submit", return_value=Future()):
            queued = client.post("/v1/specifications/industrial_demo/runs", json=body)
        self.assertEqual(queued.status_code, 202)
        run_id = queued.json()["run_id"]
        response = client.get(f"/v1/runs/{run_id}")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("raw_path", response.json())
        self.assertNotIn("request_fingerprint", response.json())
        self.assertEqual(client.get(f"/v1/runs/{run_id}/evidence").status_code, 409)
        self.assertEqual(client.post(f"/v1/runs/{run_id}/cancel").json()["result"], "CANCELLED")
        self.assertEqual(client.get(f"/v1/runs/{run_id}/evidence").status_code, 404)
        self.assertEqual(client.get(f"/v1/runs/{run_id}/export").status_code, 409)

    def test_interrupted_run_recovery_does_not_invent_a_verdict(self):
        spec, _ = parse_system(json.dumps(self.raw))
        api.store.save_spec(spec.system_id, spec.digest, spec.canonical_json)
        run_id = uuid.uuid4().hex
        raw_path = ROOT / "evidence" / "phase01" / "raw" / f"{run_id}.json"
        api.store.create_run(run_id, spec.digest, "control_sensor_sample", str(raw_path))
        self.assertEqual(api.store.recover_interrupted_runs(), 1)
        recovered = api.store.get_run(run_id)
        self.assertEqual(recovered["status"], "BLOCKED")
        self.assertIn("final verification verdict", recovered["error"])
        self.assertEqual(recovered["events"][-1]["stage"], "INTERRUPTED")
        self.assertEqual(TestClient(app, headers={"host": "127.0.0.1:8765"}).get(f"/v1/runs/{run_id}/evidence").status_code, 404)

    def test_native_run_request_key_deduplicates_and_origin_is_restricted(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        self.assertEqual(client.post("/v1/specifications",
                         json={"specification": self.raw}, headers={"Origin": "http://attacker.invalid"}).status_code, 403)
        rebinding = TestClient(app, headers={"host": "attacker.invalid:8765"})
        self.assertEqual(rebinding.get("/v1/health").status_code, 403)
        self.assertEqual(client.post("/v1/specifications", json={"specification": self.raw}).status_code, 200)
        body = {"interface_id": "control_sensor_sample", "repeats": 1,
                "request_key": uuid.uuid4().hex}
        with patch.object(api._executor, "submit", return_value=Future()):
            first = client.post("/v1/specifications/industrial_demo/runs", json=body)
            second = client.post("/v1/specifications/industrial_demo/runs", json=body)
            changed = client.post("/v1/specifications/industrial_demo/runs",
                                  json={**body, "scenarios": ["normal"]})
            changed_variant = client.post("/v1/specifications/industrial_demo/runs",
                                  json={**body, "variants": ["system_sync"]})
            subset = client.post("/v1/specifications/industrial_demo/runs",
                                 json={**body, "request_key": uuid.uuid4().hex, "scenarios": ["normal"]})
            variant_subset = client.post("/v1/specifications/industrial_demo/runs",
                                 json={**body, "request_key": uuid.uuid4().hex, "variants": ["system_sync"]})
        self.assertEqual(first.status_code, 202)
        self.assertEqual(first.json()["run_id"], second.json()["run_id"])
        self.assertEqual(changed.status_code, 409)
        self.assertEqual(changed_variant.status_code, 409)
        self.assertEqual(subset.status_code, 202)
        self.assertEqual(variant_subset.status_code, 202)
        self.assertEqual(client.post("/v1/specifications/industrial_demo/runs",
                         json={**body, "request_key": uuid.uuid4().hex, "scenarios": ["normal", "normal"]}).status_code, 422)
        self.assertEqual(client.post(f"/v1/runs/{first.json()['run_id']}/cancel").json()["result"], "CANCELLED")

    def test_public_export_artifacts_omit_native_executables(self):
        with TemporaryDirectory() as temp:
            generated = Path(temp)
            (generated / "system.c").write_text("int main(void) { return 0; }", encoding="utf-8")
            (generated / "plan.json").write_text("{}", encoding="utf-8")
            (generated / "system_sync").write_bytes(b"target executable")
            (generated / "system_worker").write_bytes(b"target executable")
            archive_data = io.BytesIO()
            with api.zipfile.ZipFile(archive_data, "w") as archive:
                api._add_shareable_generated_artifacts(archive, generated)
            with api.zipfile.ZipFile(io.BytesIO(archive_data.getvalue())) as archive:
                names = set(archive.namelist())
            self.assertEqual(names, {"generated/system.c", "generated/plan.json", "generated/README.txt"})

    def test_run_rejects_excessive_repeats_and_undeclared_scenarios(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        base = {"interface_id": "control_sensor_sample", "request_key": uuid.uuid4().hex}
        self.assertEqual(client.post("/v1/specifications/industrial_demo/runs",
                         json={**base, "repeats": 6}).status_code, 422)
        self.assertEqual(client.post("/v1/specifications/industrial_demo/runs",
                         json={**base, "request_key": uuid.uuid4().hex, "scenarios": ["arbitrary"]}).status_code, 422)

    def test_native_worker_marks_simulated_ssh_authentication_failure_blocked(self):
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertFalse(any(item.severity == "error" for item in diagnostics))
        run_id = uuid.uuid4().hex
        raw_path = ROOT / "evidence" / "phase01" / "raw" / f"{run_id}.json"
        api.store.create_run(run_id, spec.digest, "control_sensor_sample", str(raw_path))
        with patch.object(api, "run_workflow", side_effect=RuntimeError("simulated SSH authentication failure")):
            api._execute_job(run_id, spec, "control_sensor_sample", "qnx-lab", 1, ["normal"], ["system_sync"])
        record = api.store.get_run(run_id)
        self.assertEqual(record["status"], "BLOCKED")
        self.assertIn("simulated SSH authentication failure", record["error"])
        self.assertEqual(record["events"][-1]["stage"], "ERROR")

    def test_build_failure_returns_diagnostic_without_native_execution(self):
        client = TestClient(app, headers={"host": "127.0.0.1:8765"})
        self.raw["system_id"] = f"test_build_{uuid.uuid4().hex[:8]}"
        spec, diagnostics = parse_system(json.dumps(self.raw))
        self.assertFalse(any(item.severity == "error" for item in diagnostics))
        api.store.save_spec(spec.system_id, spec.digest, spec.canonical_json)
        with patch.object(api, "build", side_effect=RuntimeError("simulated compiler failure")):
            response = client.post(f"/v1/specifications/{spec.system_id}/build",
                                   json={"interface_id": "control_sensor_sample"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("simulated compiler failure", str(response.json()))


if __name__ == "__main__":
    unittest.main()
