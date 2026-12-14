"""Independently evaluate one genuine native fault-injection run."""
import argparse
import json
import re
from pathlib import Path

from compiler.contract import load_contract, strict_json
from verification.check import check_run


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contract", type=Path)
    parser.add_argument("evidence", type=Path)
    args = parser.parse_args()
    contract = load_contract(args.contract)
    evidence = strict_json(args.evidence.read_text(encoding="utf-8"))
    target = evidence.get("target", {})
    native = (evidence.get("origin") == "qnx-fault-injection"
              and target.get("sysname") == "QNX"
              and re.fullmatch(r"8\.0(?:\.[0-9]+)?", str(target.get("release", "")))
              and re.fullmatch(r"[0-9a-f]{64}", str(evidence.get("binary_sha256", ""))))
    result = (check_run(contract, "worker", "normal", evidence.get("run", {}))
              if native else {"result": "INCONCLUSIVE", "reason": "missing QNX 8.0 provenance"})
    report = {"origin": evidence.get("origin"), "target": target, **result}
    print(json.dumps(report, indent=2))
    raise SystemExit({"PASS": 0, "FAIL": 1, "INCONCLUSIVE": 2}[report["result"]])


if __name__ == "__main__":
    main()
