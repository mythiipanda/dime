import re
import shutil
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[1]
DOCKERFILE = ROOT / "Dockerfile"


def runtime_python_version():
    text = DOCKERFILE.read_text(encoding="utf-8")
    match = re.search(r"^FROM python:(\d+\.\d+)[.-]", text, re.MULTILINE)
    if not match:
        raise SystemExit("Dockerfile runtime base does not pin a python:<major.minor> image")
    return match.group(1)


def main(argv):
    if shutil.which("uv") is None:
        print("FAIL  uv is required to compile requirements-lock.txt")
        return 1
    version = runtime_python_version()
    command = [
        "uv", "pip", "compile", "requirements.txt",
        "--generate-hashes",
        "--python-version", version,
        "--python-platform", "x86_64-manylinux_2_28",
        "-o", "requirements-lock.txt",
    ]
    result = subprocess.run(command, cwd=ROOT)
    if result.returncode != 0:
        print("FAIL  uv pip compile did not produce a lock")
        return 1
    print(f"PASS  requirements-lock.txt compiled for python {version} manylinux x86_64")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
