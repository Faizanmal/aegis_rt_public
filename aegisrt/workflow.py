"""Shared bounded workflow functions used by the CLI and local API."""
import json
import re
import sys
import uuid
from pathlib import Path

from compiler.system import SystemSpec
from compiler.system_generate import generate_system
from aegisrt.paths import confined
from scripts.build_system_qnx import build
from scripts.collect_system import collect
from verification.system_check import evaluate
from compiler.contract import strict_json

ROOT = Path(__file__).resolve().parents[1]


def generated_dir(spec: SystemSpec, interface_id: str) -> Path:
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", interface_id):
        raise ValueError("invalid interface identifier")
    return confined(ROOT / "build" / "systems" / spec.system_id / spec.digest[:12] / interface_id,
                    ROOT / "build" / "systems")


def ensure_generated(spec: SystemSpec, interface_id: str) -> tuple[Path, dict]:
    directory = generated_dir(spec, interface_id)
    if not directory.exists():
        plan = generate_system(spec, interface_id, directory)
        return directory, plan
    directory = confined(directory, ROOT / "build" / "systems", must_exist=True)
    plan = strict_json((directory / "plan.json").read_text(encoding="utf-8"))
    if plan.get("system_sha256") != spec.digest or plan.get("interface_id") != interface_id:
        raise ValueError("cached generated artifacts do not match this contract")
    return directory, plan


def run_workflow(spec: SystemSpec, interface_id: str, run_id: str | None = None,
                 progress=None, repeats: int = 5, target: str = "qnx-lab",
                 scenarios: list[str] | None = None, variants: list[str] | None = None) -> dict:
    run_id = run_id or uuid.uuid4().hex
    if not re.fullmatch(r"[a-f0-9]{32}", run_id):
        raise ValueError("invalid run identifier")
    def mark(stage, message):
        if progress:
            progress(stage, message)
    directory, plan = ensure_generated(spec, interface_id)
    mark("GENERATE", f"Generated {interface_id} from {spec.digest[:12]}")
    build_report = build(directory)
    (directory / "build-report.json").write_text(json.dumps(build_report, indent=2) + "\n", encoding="utf-8")
    mark("BUILD", "Both QNX x86_64 variants compiled")
    evidence = ROOT / "evidence" / "phase01"
    raw_path = evidence / "raw" / f"{run_id}.json"
    if target != "qnx-lab" or not 1 <= repeats <= 5:
        raise ValueError("native target is qnx-lab and repeats must be 1 through 5")
    selected_scenarios = scenarios if scenarios is not None else plan["scenarios"]
    if (not selected_scenarios or any(scenario not in plan["scenarios"] for scenario in selected_scenarios)
            or len(set(selected_scenarios)) != len(selected_scenarios)):
        raise ValueError("scenarios must be a non-empty selection declared by the interface")
    selected_scenarios = [scenario for scenario in plan["scenarios"] if scenario in selected_scenarios]
    selected_variants = variants if variants is not None else plan["variants"]
    if (not selected_variants or any(variant not in plan["variants"] for variant in selected_variants)
            or len(set(selected_variants)) != len(selected_variants)):
        raise ValueError("variants must be a non-empty selection declared by the interface")
    selected_variants = [variant for variant in plan["variants"] if variant in selected_variants]
    bundle = collect(directory, raw_path, run_id, target, repeats, selected_scenarios, selected_variants)
    mark("EXECUTE", f"Collected {len(bundle['runs'])} QNX scenario runs")
    report = evaluate(bundle, {**plan, "scenarios": selected_scenarios, "variants": selected_variants})
    report_path = evidence / "derived" / f"{run_id}.report.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    counterexample_path = None
    if report.get("counterexample"):
        counterexample_path = evidence / "counterexamples" / f"{run_id}.json"
        counterexample_path.parent.mkdir(parents=True, exist_ok=True)
        counterexample_path.write_text(json.dumps(report["counterexample"], indent=2) + "\n", encoding="utf-8")
    mark("VERIFY", f"Independent verdict: {report['result']}")
    return {"run_id": run_id, "generated_dir": str(directory), "build": build_report,
            "raw_path": str(raw_path), "report_path": str(report_path),
            "counterexample_path": str(counterexample_path) if counterexample_path else None,
            "report": report}
