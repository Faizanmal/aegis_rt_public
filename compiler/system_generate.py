"""Generate the Phase 01 native service pair for one selected contract interface."""
import argparse
import hashlib
import json
import re
from pathlib import Path
from string import Template

from compiler.system import load_system
from aegisrt.paths import confined

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = Path(__file__).with_name("system_templates") / "system.c"


def generate_system(spec, interface_id: str, output: Path) -> dict:
    matches = [item for item in spec.interfaces if item.id == interface_id]
    if not matches:
        raise ValueError(f"unknown interface {interface_id!r}")
    if output.exists() and any(output.iterdir()):
        raise ValueError("output directory must be empty")
    interface = matches[0]
    parameters = {
        "contract_id": spec.digest,
        "system_id": spec.system_id,
        "interface_id": interface.id,
        "caller_id": interface.caller_service,
        "server_id": interface.server_service,
        "timeout_ns": interface.blocking_budget_ms * 1_000_000,
        "blocking_budget_ns": interface.blocking_budget_ms * 1_000_000,
        "response_deadline_ns": interface.response_deadline_ms * 1_000_000,
        "max_age_ns": interface.max_age_ms * 1_000_000,
    }
    output.mkdir(parents=True, exist_ok=True)
    source = Template(TEMPLATE.read_text(encoding="utf-8")).substitute(parameters)
    source_path = output / "system.c"
    source_path.write_text(source, encoding="utf-8", newline="\n")
    artifacts = {"system.c": hashlib.sha256(source_path.read_bytes()).hexdigest()}
    plan = {
        "version": 1,
        "system_id": spec.system_id,
        "system_sha256": spec.digest,
        "interface_id": interface.id,
        "caller_service": interface.caller_service,
        "server_service": interface.server_service,
        "scenarios": list(interface.verification),
        "variants": ["system_sync", "system_worker"],
        "timing_ns": {
            "timeout": interface.blocking_budget_ms * 1_000_000,
            "blocking_budget": interface.blocking_budget_ms * 1_000_000,
            "response_deadline": interface.response_deadline_ms * 1_000_000,
            "max_age": interface.max_age_ms * 1_000_000,
        },
        "artifacts": artifacts,
    }
    (output / "plan.json").write_text(json.dumps(plan, sort_keys=True, indent=2) + "\n",
                                       encoding="utf-8", newline="\n")
    return plan


def safe_output(path: Path) -> Path:
    base = ROOT / "build" / "systems"
    candidate = path if path.is_absolute() else ROOT / path
    return confined(candidate, base)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    parser.add_argument("--interface", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    spec, diagnostics = load_system(args.spec)
    errors = [item for item in diagnostics if item.severity == "error"]
    if spec is None or errors:
        parser.exit(2, "\n".join(f"{d.location}: {d.code}: {d.message}" for d in diagnostics) + "\n")
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", args.interface):
        parser.error("invalid interface identifier")
    try:
        plan = generate_system(spec, args.interface, safe_output(args.output))
    except (OSError, ValueError) as error:
        parser.exit(2, f"{error}\n")
    print(json.dumps({"result": "PASS", "system_sha256": spec.digest,
                      "diagnostics": [d.__dict__ for d in diagnostics], "plan": plan}, indent=2))


if __name__ == "__main__":
    main()
