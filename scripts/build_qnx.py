"""Cross-compile the isolated experiment and both generated variants with qcc."""
import argparse
import subprocess
from pathlib import Path

TARGETS = ("gcc_ntox86_64", "gcc_ntoaarch64le")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generated", type=Path)
    parser.add_argument("--target", choices=TARGETS, default=TARGETS[0])
    parser.add_argument("--qcc", default="qcc")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    generated = args.generated.resolve()
    flags = [args.qcc, "-V" + args.target, "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-O2"]
    sources = ["main.c", "client.c", "server.c"]
    commands = [
        ["-o", "ipc", str(root / "native" / "experiments" / "ipc.c")],
        ["-Vgcc_ntox86_64_cxx", "-std=gnu++17", "-Wall", "-Wextra", "-Werror",
         "-O2", "-o", "cxx-smoke", str(root / "native" / "experiments" / "smoke.cpp")],
        ["-o", "sync", *sources],
        ["-DWORKER_VARIANT", "-o", "worker", *sources],
    ]
    try:
        for options in commands:
            command = ([args.qcc, *options] if options[0] == "-Vgcc_ntox86_64_cxx"
                       else flags + options)
            print(subprocess.list2cmdline(command), flush=True)
            subprocess.run(command, cwd=generated, check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    main()
