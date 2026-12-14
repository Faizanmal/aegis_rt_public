import copy
import json
import tempfile
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from compiler.contract import SCHEMA, load_contract
from compiler.generate import generate
from verification.check import check_bundle, check_run

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "schemas" / "echo.json"
TICK = 1_000_000


def fixture(contract, late=False):
    """Hand-authored event relationships for checker testing. Never target evidence."""
    zero = 10_000 * TICK
    value = contract.request_value
    baseline = {
        "normal": [("call_start", 1, 0, 0), ("received", 2, value, 0),
                   ("reply_start", 3, value, 0), ("replied", 4, 0, 0),
                   ("ok", 5, value, 0), ("sample", 5, zero + 3 * TICK, 0)],
        "no_receive": [("call_start", 1, 0, 0), ("timeout", 152, 0, 1)],
        "delayed_reply": [("call_start", 1, 0, 0), ("received", 2, value, 0),
                          ("timeout", 152, 0, 1), ("reply_start", 703, value, 0),
                          ("stale_reply", 704, 0, 1)],
        "unavailable": [("unavailable", 1, 0, 1)],
        "timeout": [("call_start", 1, 0, 0), ("timeout", 152, 0, 1),
                    ("probe_start", 153, 0, 0), ("queue_empty", 304, 0, 1)],
    }
    runs = []
    for variant in ("sync", "worker"):
        for scenario, rows in baseline.items():
            rows = list(rows)
            if late and variant == "worker" and scenario == "normal":
                # 351 ms response, 350 ms call, 1 ms freshness.
                rows[-4:] = [("reply_start", 350, value, 0), ("replied", 350, 0, 0),
                             ("ok", 351, value, 0), ("sample", 351, zero + 350 * TICK, 0)]
            rows = [("operation_start", 0, value, 0), *rows, ("end", 900, 0, 0)]
            stdout = "\n".join(json.dumps({
                "contract": contract.digest, "variant": variant, "scenario": scenario,
                "event": name, "ns": zero + ms * TICK, "data": data, "errno": error,
            }) for name, ms, data, error in rows)
            runs.append({"variant": variant, "scenario": scenario, "repeat": 1,
                         "exit": 0, "stdout": stdout + "\n", "stderr": ""})
    return {"origin": "host-fixture", "contract_sha256": contract.digest, "repeats": 1, "runs": runs}


class ContractTests(unittest.TestCase):
    def setUp(self):
        self.input = json.loads(EXAMPLE.read_text(encoding="utf-8"))

    def validate_mutation(self, mutate, message):
        mutate(self.input)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "invalid.json"
            path.write_text(json.dumps(self.input), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, message):
                load_contract(path)

    def test_schema_and_example(self):
        Draft202012Validator.check_schema(json.loads(SCHEMA.read_text(encoding="utf-8")))
        self.assertEqual(load_contract(EXAMPLE).request_value, 42)

    def test_rejects_retry(self):
        self.validate_mutation(lambda obj: obj["retry"].update(policy="automatic"), "retry")

    def test_rejects_unknown(self):
        self.validate_mutation(lambda obj: obj.update(extra=5), "Additional properties")

    def test_rejects_ambiguous_budget(self):
        self.validate_mutation(lambda obj: obj["timeout"].update(after_ms=500), "blocking_budget")

    def test_rejects_short_fault(self):
        self.validate_mutation(lambda obj: obj["verification"].update(reply_delay_ms=499), "reply_delay")

    def test_rejects_missing_state(self):
        self.validate_mutation(lambda obj: obj["timeout"].update(states=["SEND"]), "states")

    def test_rejects_float(self):
        self.validate_mutation(lambda obj: obj["timeout"].update(after_ms=150.0), "integer JSON tokens")

    def test_rejects_identifier_newline(self):
        self.validate_mutation(lambda obj: obj.update(service="echo\n"), "invalid service")

    def test_rejects_duplicate_key(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "duplicate.json"
            path.write_text('{"service": 1, "service": 2}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "duplicate JSON key"):
                load_contract(path)

    def test_deterministic_output_with_reordered_input(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            reordered = root / "contract.json"
            reordered.write_text(json.dumps(self.input, sort_keys=True), encoding="utf-8")
            first, second = root / "first", root / "second"
            generate(load_contract(EXAMPLE), first)
            generate(load_contract(reordered), second)
            outputs = {file.name: file.read_bytes() for file in first.iterdir()}
            self.assertEqual(outputs, {file.name: file.read_bytes() for file in second.iterdir()})
            self.assertEqual(set(outputs), {"messages.h", "client.c", "server.c", "main.c", "Makefile", "plan.json"})
            self.assertIn(b"MsgSend(", outputs["client.c"])
            self.assertIn(b"MsgReply(", outputs["server.c"])


class CheckerTests(unittest.TestCase):
    def setUp(self):
        self.contract = load_contract(EXAMPLE)
        self.bundle = fixture(self.contract)

    def report(self):
        return check_bundle(self.contract, self.bundle)

    def change_event(self, name, **fields):
        run = self.bundle["runs"][0]
        rows = [json.loads(line) for line in run["stdout"].splitlines()]
        next(row for row in rows if row["event"] == name).update(fields)
        run["stdout"] = "\n".join(map(json.dumps, rows))

    def test_complete_fixture(self):
        report = self.report()
        self.assertEqual(report["result"], "PASS")
        self.assertEqual(report["origin"], "host-fixture")

    def test_detects_injected_deadline_violation(self):
        report = check_bundle(self.contract, fixture(self.contract, late=True))
        self.assertEqual(report["result"], "FAIL")
        self.assertEqual(report["worker_failures_after_sync_pass"], [{"scenario": "normal", "repeat": 1}])
        self.assertTrue(any(row["reason"] == "response deadline exceeded" for row in report["runs"]))

    def test_detects_native_bad_reply_before_process_failure(self):
        run = self.bundle["runs"][5]
        rows = [json.loads(line) for line in run["stdout"].splitlines()]
        next(row for row in rows if row["event"] == "reply_start")["data"] = 43
        run["stdout"] = "\n".join(map(json.dumps, rows))
        run["exit"] = 1
        result = check_run(self.contract, "worker", "normal", run)
        self.assertEqual(result["result"], "FAIL")
        self.assertEqual(result["reason"], "target reply value differs from request")
        self.assertEqual(result["observed_value"], 43)

    def test_detects_blocking_budget_violation(self):
        self.change_event("ok", ns=10_600 * TICK)
        self.assertEqual(self.report()["runs"][0]["reason"], "blocking budget violated or timestamps reversed")

    def test_detects_stale_sample(self):
        for name in ("ok", "sample"):
            self.change_event(name, ns=10_250 * TICK)
        self.assertEqual(self.report()["runs"][0]["reason"], "reply sample too old")

    def test_detects_early_timeout(self):
        run = self.bundle["runs"][1]
        run["stdout"] = run["stdout"].replace(str(10_152 * TICK), str(10_010 * TICK))
        self.assertEqual(self.report()["runs"][1]["reason"], "timeout before configured expiration")

    def test_missing_run_is_inconclusive(self):
        self.bundle["runs"].pop()
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_missing_event_is_inconclusive(self):
        run = self.bundle["runs"][0]
        run["stdout"] = "\n".join(line for line in run["stdout"].splitlines() if '"event": "sample"' not in line)
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_invalid_event_number_is_inconclusive(self):
        self.change_event("sample", ns=True)
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_duplicate_event_is_inconclusive(self):
        run = self.bundle["runs"][0]
        run["stdout"] += run["stdout"].splitlines()[0] + "\n"
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_duplicate_run_is_inconclusive(self):
        self.bundle["runs"].append(copy.deepcopy(self.bundle["runs"][0]))
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_identity_mismatch_is_inconclusive(self):
        self.change_event("sample", contract="another")
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_native_origin_needs_provenance(self):
        self.bundle["origin"] = "qnx-ssh"
        self.assertEqual(self.report()["result"], "INCONCLUSIVE")

    def test_missing_exit_is_inconclusive(self):
        run = self.bundle["runs"][0]
        del run["exit"]
        self.assertEqual(check_run(self.contract, "sync", "normal", run)["result"], "INCONCLUSIVE")


if __name__ == "__main__":
    unittest.main()
