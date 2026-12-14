"""Run both generated binaries and the isolated probes on a QNX target over SSH."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

from compiler.contract import strict_json

VARIANTS = ("sync", "worker")
EXPERIMENTS = ("pulse", "send", "reply", "unblock", "inherit", "fixed", "validation", "restart")


def invoke(command, timeout=60):
    try:
        result = subprocess.run(command, capture_output=True, encoding="utf-8",
                                errors="replace", timeout=timeout)
        return {"exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
    except subprocess.TimeoutExpired as error:
        return {"exit": None, "stdout": (error.stdout or b"").decode("utf-8", "replace"),
                "stderr": (error.stderr or b"").decode("utf-8", "replace") + "\ncollector watchdog expired"}


def require_success(result):
    if result["exit"] != 0:
        raise ValueError(f"deployment command exited {result['exit']}: {result['stderr'].strip()}")
    return result["stdout"].strip()


def collect(args, bundle):
    plan = strict_json((args.generated / "plan.json").read_text(encoding="utf-8"))
    scenarios = plan["scenarios"]
    if (plan["variants"] != list(VARIANTS)
            or scenarios != ["normal", "no_receive", "delayed_reply", "unavailable", "timeout"]):
        raise ValueError("invalid scenario plan")
    bundle["contract_sha256"] = plan["contract_sha256"]
    binaries = {name: args.generated / name for name in (*VARIANTS, "ipc", "cxx-smoke")}
    bundle["binary_sha256"] = {name: hashlib.sha256(path.read_bytes()).hexdigest()
                               for name, path in binaries.items()}
    ssh = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
           "-o", "StrictHostKeyChecking=yes", "-o", "MACs=hmac-sha2-256-etm@openssh.com",
           "-p", str(args.port), args.target]

    def remote(command, timeout=60):
        return invoke([*ssh, command], timeout)

    metadata = {key: require_success(remote(command)) for key, command in
                (("sysname", "uname -s"), ("release", "uname -r"), ("uname", "uname -a"))}
    bundle["target"] = {**metadata, "label": args.label}
    if metadata["sysname"] != "QNX" or not re.fullmatch(r"8\.0(?:\.[0-9]+)?", metadata["release"]):
        raise ValueError("target did not identify itself as QNX 8.0.x")
    directory = require_success(remote("mktemp -d /tmp/aegis-phase00.XXXXXXXX"))
    if not re.fullmatch(r"/tmp/aegis-phase00\.[A-Za-z0-9]{8}", directory):
        raise ValueError("unexpected target directory")
    bundle["target"]["artifact_directory"] = directory
    require_success(invoke(["scp", "-O", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
                            "-o", "StrictHostKeyChecking=yes", "-o", "MACs=hmac-sha2-256-etm@openssh.com",
                            "-P", str(args.port),
                            *map(str, binaries.values()), f"{args.target}:{directory}/"]))
    require_success(remote(f"chmod 700 {directory}/sync {directory}/worker {directory}/ipc {directory}/cxx-smoke"))
    bundle["cxx_smoke"] = remote(f"{directory}/cxx-smoke", timeout=10)

    for experiment in EXPERIMENTS:
        bundle["experiments"].append({"experiment": experiment,
                                      **remote(f"{directory}/ipc {experiment}", timeout=15)})
    for repeat in range(1, args.repeats + 1):
        order = VARIANTS if repeat % 2 else VARIANTS[::-1]
        for scenario in scenarios:
            for variant in order:
                bundle["runs"].append({
                    "variant": variant, "scenario": scenario, "repeat": repeat,
                    **remote(f"{directory}/{variant} {scenario}", timeout=45),
                })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generated", type=Path)
    parser.add_argument("target", help="SSH config host or user@host")
    parser.add_argument("output", type=Path)
    parser.add_argument("--label", required=True, help="target hardware or VM configuration")
    parser.add_argument("--port", type=int, default=22)
    parser.add_argument("--repeats", type=int, default=5)
    args = parser.parse_args()
    if not re.fullmatch(r"(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]*", args.target):
        parser.error("use a host alias, IPv4 address, or user@host")
    if not 1 <= args.port <= 65535 or not 1 <= args.repeats <= 1000:
        parser.error("invalid port or repeat count")
    args.generated = args.generated.resolve()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    bundle = {"origin": "qnx-ssh", "repeats": args.repeats, "experiments": [], "runs": []}
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        try:
            collect(args, bundle)
        except (OSError, ValueError, KeyError, TypeError) as error:
            bundle["collection_error"] = str(error)
        finally:
            json.dump(bundle, output, indent=2)
            output.write("\n")
    if "collection_error" in bundle:
        parser.exit(2, bundle["collection_error"] + "\n")


if __name__ == "__main__":
    main()
