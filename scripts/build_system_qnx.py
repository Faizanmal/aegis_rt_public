"""Build generated cross-process service programs for QNX x86_64."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from aegisrt.paths import confined

ROOT = Path(__file__).resolve().parents[1]


def build(generated: Path, timeout: int = 120) -> dict:
    generated = confined(generated if generated.is_absolute() else ROOT / generated,
                         ROOT / "build" / "systems", must_exist=True)
    source = generated / "system.c"
    if not source.is_file() or source.is_symlink():
        raise ValueError("generated system.c is missing or unsafe")
    flags = ["qcc", "-Vgcc_ntox86_64", "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-O2"]
    results = {}
    for variant, macros in (("system_sync", []), ("system_worker", ["-DWORKER_VARIANT"])):
        output = generated / variant
        command = [*flags, *macros, "-o", str(output), str(source)]
        try:
            result = subprocess.run(command, cwd=generated, capture_output=True, text=True,
                                    errors="replace", timeout=timeout)
        except subprocess.TimeoutExpired as error:
            raise RuntimeError(f"{variant} build timed out after {timeout}s") from error
        results[variant] = {"command": command, "exit": result.returncode,
                            "stdout": result.stdout, "stderr": result.stderr}
        if result.returncode:
            raise RuntimeError(json.dumps(results[variant]))
    hashes = {name: hashlib.sha256((generated / name).read_bytes()).hexdigest()
              for name in ("system_sync", "system_worker")}
    return {"result": "PASS", "builds": results, "binary_sha256": hashes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generated", type=Path)
    args = parser.parse_args()
    try:
        report = build(args.generated.resolve())
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(2, f"{error}\n")
    path = args.generated / "build-report.json"
    path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
