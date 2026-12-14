"""Deploy and execute only generated system binaries on the qnx-lab target."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from compiler.contract import strict_json
from aegisrt.paths import confined
SAFE_ID = re.compile(r"^[a-f0-9]{32}$")


def invoke(command, timeout=20):
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=timeout)
        return {"exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout.decode("utf-8", "replace") if isinstance(error.stdout, bytes) else (error.stdout or "")
        stderr = error.stderr.decode("utf-8", "replace") if isinstance(error.stderr, bytes) else (error.stderr or "")
        return {"exit": None, "stdout": stdout, "stderr": stderr + "\nexecution watchdog expired"}


def require(result, label):
    if result["exit"] != 0:
        raise ValueError(f"{label} failed: {result['stderr'].strip()}")
    return result["stdout"].strip()


def collect(generated: Path, output: Path, run_id: str, target: str = "qnx-lab", repeats: int = 5,
            scenarios: list[str] | None = None, variants: list[str] | None = None) -> dict:
    if target != "qnx-lab":
        raise ValueError("target is allowlisted to qnx-lab")
    if not SAFE_ID.fullmatch(run_id):
        raise ValueError("run_id must be 32 lowercase hexadecimal characters")
    base = ROOT / "build" / "systems"
    generated = confined(generated if generated.is_absolute() else ROOT / generated,
                         base, must_exist=True)
    for path in (generated, generated / "system_sync", generated / "system_worker", generated / "system.c", generated / "plan.json"):
        if path.is_symlink():
            raise ValueError("symlink artifacts are not allowed")
    plan = strict_json((generated / "plan.json").read_text(encoding="utf-8"))
    if (plan.get("scenarios") != ["normal", "incorrect_response"]
            or plan.get("variants") != ["system_sync", "system_worker"]
            or not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", str(plan.get("interface_id", "")))
            or not re.fullmatch(r"[0-9a-f]{64}", str(plan.get("system_sha256", "")))):
        raise ValueError("generated plan is malformed or contains unsupported execution requests")
    selected_scenarios = scenarios if scenarios is not None else plan["scenarios"]
    if (not isinstance(selected_scenarios, list) or not selected_scenarios
            or any(not isinstance(scenario, str) or scenario not in plan["scenarios"] for scenario in selected_scenarios)
            or len(set(selected_scenarios)) != len(selected_scenarios)):
        raise ValueError("scenarios must be a non-empty selection from the generated plan")
    selected_scenarios = [scenario for scenario in plan["scenarios"] if scenario in selected_scenarios]
    selected_variants = variants if variants is not None else plan["variants"]
    if (not isinstance(selected_variants, list) or not selected_variants
            or any(not isinstance(variant, str) or variant not in plan["variants"] for variant in selected_variants)
            or len(set(selected_variants)) != len(selected_variants)):
        raise ValueError("variants must be a non-empty selection from the generated plan")
    selected_variants = [variant for variant in plan["variants"] if variant in selected_variants]
    binaries = {name: generated / name for name in plan["variants"]}
    if set(binaries) != {"system_sync", "system_worker"} or any(not path.is_file() for path in binaries.values()):
        raise ValueError("generated system plan or executable set is invalid")
    ssh = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=yes",
           "-o", "MACs=hmac-sha2-256-etm@openssh.com", target]

    def remote(command, timeout=20):
        return invoke([*ssh, command], timeout)

    metadata = {key: require(remote(cmd), cmd) for key, cmd in
                (("sysname", "uname -s"), ("release", "uname -r"), ("uname", "uname -a"))}
    if metadata["sysname"] != "QNX" or not re.fullmatch(r"8\.0(?:\.[0-9]+)?", metadata["release"]):
        raise ValueError("target must identify as QNX 8.0.x")
    if "x86_64" not in metadata["uname"]:
        raise ValueError("target architecture is not confirmed as x86_64")
    directory = require(remote(f"mktemp -d /tmp/aegis-phase01.{run_id[:8]}.XXXXXXXX"), "target staging")
    if not re.fullmatch(rf"/tmp/aegis-phase01\.{run_id[:8]}\.[A-Za-z0-9]{{8}}", directory):
        raise ValueError("unexpected target staging path")
    bundle = {"origin": "qnx-phase01", "run_id": run_id, "system_sha256": plan["system_sha256"],
              "interface_id": plan["interface_id"], "target": {**metadata, "artifact_directory": directory},
              "binary_sha256": {name: hashlib.sha256(path.read_bytes()).hexdigest()
                                for name, path in binaries.items()},
              "repeats": repeats, "scenarios": selected_scenarios, "variants": selected_variants, "runs": []}
    transfer = invoke(["scp", "-O", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
                       "-o", "StrictHostKeyChecking=yes", "-o", "MACs=hmac-sha2-256-etm@openssh.com",
                       *(str(path) for path in binaries.values()), f"{target}:{directory}/"])
    require(transfer, "artifact transfer")
    require(remote(f"chmod 700 {directory}/system_sync {directory}/system_worker"), "artifact permissions")
    for repeat in range(1, repeats + 1):
        for scenario in selected_scenarios:
            for variant in selected_variants:
                run = remote(f"{directory}/{variant} {scenario}", timeout=15)
                bundle["runs"].append({"variant": variant, "scenario": scenario,
                                       "repeat": repeat, **run})
    cleanup = remote(f"rm -rf {directory}")
    bundle["target_cleanup"] = {"exit": cleanup["exit"],
                                "result": "PASS" if cleanup["exit"] == 0 else "WARNING"}
    evidence_root = ROOT / "evidence" / "phase01"
    output_candidate = output if output.is_absolute() else ROOT / output
    resolved_output = confined(output_candidate, evidence_root)
    if resolved_output.exists():
        raise ValueError("evidence output must be a new file under evidence/phase01")
    output = resolved_output
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(bundle, stream, indent=2)
        stream.write("\n")
    return bundle


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generated", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--run-id", default=uuid.uuid4().hex)
    parser.add_argument("--target", default="qnx-lab")
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--scenarios", nargs="+", choices=("normal", "incorrect_response"), default=None)
    parser.add_argument("--variants", nargs="+", choices=("system_sync", "system_worker"), default=None)
    args = parser.parse_args()
    if not 1 <= args.repeats <= 20:
        parser.error("repeats must be between 1 and 20")
    try:
        result = collect(args.generated, args.output, args.run_id, args.target, args.repeats,
                         args.scenarios, args.variants)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, str(error) + "\n")
    print(json.dumps({"result": "COLLECTED", "run_id": result["run_id"],
                      "target": result["target"], "run_count": len(result["runs"])}, indent=2))


if __name__ == "__main__":
    main()
