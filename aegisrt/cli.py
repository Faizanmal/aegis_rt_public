"""Command-line access to the Phase 01 engineering workflow."""
import argparse
import json
import sys
import uuid
from pathlib import Path

from compiler.system import load_system
from compiler.system_generate import generate_system, safe_output
from compiler.contract import strict_json
from verification.system_check import evaluate
from aegisrt import store
from aegisrt.workflow import build, ensure_generated, run_workflow


def emit(value):
    print(json.dumps(value, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(prog="aegis", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("validate", "analyze"):
        child = sub.add_parser(name)
        child.add_argument("spec", type=Path)
    generate = sub.add_parser("generate")
    generate.add_argument("spec", type=Path)
    generate.add_argument("--interface", required=True)
    generate.add_argument("--output", type=Path)
    build_parser = sub.add_parser("build")
    build_parser.add_argument("spec", type=Path)
    build_parser.add_argument("--interface", required=True)
    run = sub.add_parser("run")
    run.add_argument("spec", type=Path)
    run.add_argument("--interface", required=True)
    run.add_argument("--run-id", default=uuid.uuid4().hex)
    verify = sub.add_parser("verify")
    verify.add_argument("generated", type=Path)
    verify.add_argument("raw", type=Path)
    args = parser.parse_args()
    if args.command == "verify":
        report = evaluate(strict_json(args.raw.read_text(encoding="utf-8")),
                          strict_json((args.generated / "plan.json").read_text(encoding="utf-8")))
        emit(report)
        raise SystemExit(0 if report["result"] == "PASS" else 1)

    spec, diagnostics = load_system(args.spec)
    if spec is None or any(item.severity == "error" for item in diagnostics):
        emit({"result": "FAIL", "diagnostics": [item.__dict__ for item in diagnostics]})
        raise SystemExit(2)
    store.initialize()
    store.save_spec(spec.system_id, spec.digest, spec.canonical_json)
    if args.command in ("validate", "analyze"):
        emit({"result": "PASS", "system_id": spec.system_id, "system_sha256": spec.digest,
              "services": [item.__dict__ for item in spec.services],
              "interfaces": [item.__dict__ for item in spec.interfaces],
              "diagnostics": [item.__dict__ for item in diagnostics]})
    elif args.command == "generate":
        directory = args.output or (Path("build/systems") / spec.system_id / spec.digest[:12] / args.interface)
        directory = safe_output(directory)
        manifest = generate_system(spec, args.interface, directory)
        store.save_artifact(spec.digest, args.interface, str(directory), json.dumps(manifest))
        emit({"result": "PASS", "generated_dir": str(directory), "manifest": manifest})
    elif args.command == "build":
        directory, _ = ensure_generated(spec, args.interface)
        emit(build(directory))
    elif args.command == "run":
        store.create_run(args.run_id, spec.digest, args.interface,
                         str(Path("evidence/phase01/raw") / f"{args.run_id}.json"))
        store.update_run(args.run_id, "RUNNING")
        try:
            result = run_workflow(spec, args.interface, args.run_id,
                                  lambda stage, msg: store.add_event(args.run_id, stage, msg))
            store.update_run(args.run_id, result["report"]["result"], result["report_path"],
                             result["counterexample_path"])
            emit(result)
        except Exception as error:
            store.update_run(args.run_id, "BLOCKED", error=str(error))
            raise


if __name__ == "__main__":
    main()
