"""Generate deterministic QNX sources, build recipes, and a scenario plan."""
import argparse
import json
from pathlib import Path
from string import Template

from compiler.contract import Contract, load_contract

TEMPLATES = Path(__file__).with_name("templates")
VARIANTS = ("sync", "worker")


def generate(contract: Contract, output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    parameters = {
        **vars(contract),
        "scenario_names": ", ".join(json.dumps(name) for name in contract.scenarios),
    }
    # Keep the Phase 00 contract generator scoped to its original templates.
    # The system-level compiler owns its templates in compiler/system_templates.
    for source in sorted(TEMPLATES.iterdir()):
        body = source.read_text(encoding="utf-8")
        if source.suffix in {".c", ".h"}:
            body = Template(body).substitute(parameters)
        (output / source.name).write_text(body, encoding="utf-8", newline="\n")
    plan = {
        "contract_sha256": contract.digest,
        "variants": list(VARIANTS),
        "scenarios": list(contract.scenarios),
    }
    (output / "plan.json").write_text(
        json.dumps(plan, sort_keys=True, indent=2) + "\n", encoding="utf-8", newline="\n"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contract", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        generate(load_contract(args.contract), args.output)
    except (OSError, ValueError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    main()
