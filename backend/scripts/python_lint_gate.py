import json
import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
CONFIG = ROOT / "ruff.toml"
BASELINE = SCRIPT.with_name("python_lint_baseline.json")
ERROR_LINE = re.compile(r"^([\w./-]+\.py):(\d+):(\d+): ([A-Z]+\d+) ")


def parse_error_counts(output):
    counts = {}
    for line in output.splitlines():
        match = ERROR_LINE.match(line.strip())
        if match:
            name = match.group(1)
            counts[name] = counts.get(name, 0) + 1
    return counts


def compare_counts(current, baseline):
    failures = []
    for name in sorted(current):
        count = current[name]
        base = baseline.get(name)
        if base is None:
            failures.append(
                f"{name}: {count} ruff violation(s) in a file with no baseline entry; fix them instead of introducing new lint debt"
            )
        elif count > base:
            failures.append(
                f"{name}: ruff violations grew from ratchet baseline {base} to {count}; the count may only shrink"
            )
    return failures


def python_files():
    result = subprocess.run(
        ["git", "ls-files", "*.py"],
        cwd=ROOT, capture_output=True, text=True, check=True,
    )
    return sorted(line for line in result.stdout.splitlines() if line.strip())


def run_ruff():
    if not CONFIG.exists():
        raise SystemExit(f"missing {CONFIG.relative_to(ROOT)}")
    files = python_files()
    if not files:
        raise SystemExit("git ls-files returned no python files; refusing to vacuously pass")
    result = subprocess.run(
        [sys.executable, "-m", "ruff", "check", "--config", str(CONFIG),
         "--output-format", "concise", "--no-cache", *files],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if "No module named ruff" in result.stderr:
        raise SystemExit("ruff is not installed for this python; refusing to vacuously pass")
    return result.stdout + result.stderr


def load_baseline(path=BASELINE):
    raw = json.loads(path.read_text(encoding="utf-8"))
    files = raw.get("files")
    if not isinstance(files, dict):
        raise ValueError("python lint baseline must hold a files object")
    return {str(name): int(count) for name, count in files.items()}


def write_baseline(counts, path=BASELINE):
    payload = {"files": {name: counts[name] for name in sorted(counts)}}
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


SELF_TEST_OUTPUT = """backend/alpha.py:3:11: F401 `os` imported but unused
backend/alpha.py:9:5: E741 ambiguous variable name
backend/beta.py:1:1: F841 local variable assigned but never used
Found 3 errors.
not-an-error-line.py but no location
"""


def self_test():
    failures = []
    counts = parse_error_counts(SELF_TEST_OUTPUT)
    if counts != {"backend/alpha.py": 2, "backend/beta.py": 1}:
        failures.append(f"parser counted {counts}, expected alpha=2 beta=1")
    grown = compare_counts({"backend/alpha.py": 3}, {"backend/alpha.py": 2})
    if len(grown) != 1 or "grew from ratchet baseline 2 to 3" not in grown[0]:
        failures.append(f"compare_counts missed a grown file: {grown}")
    novel = compare_counts({"backend/gamma.py": 1}, {"backend/alpha.py": 2})
    if len(novel) != 1 or "no baseline entry" not in novel[0]:
        failures.append(f"compare_counts missed a new file: {novel}")
    shrunk = compare_counts({"backend/alpha.py": 1}, {"backend/alpha.py": 2})
    if shrunk:
        failures.append(f"compare_counts flagged a shrinkage: {shrunk}")
    clean = compare_counts({}, {"backend/alpha.py": 2})
    if clean:
        failures.append(f"compare_counts flagged an empty current run: {clean}")
    if failures:
        for failure in failures:
            print("FAIL python_lint_gate self-test:", failure)
        return 1
    print("PASS python_lint_gate self-test cases")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    current = parse_error_counts(run_ruff())
    if "--write-baseline" in argv:
        payload = write_baseline(current)
        total = sum(payload["files"].values())
        print(f"wrote {BASELINE.relative_to(ROOT)} with {total} violation(s) across {len(payload['files'])} file(s)")
        return 0
    baseline = load_baseline()
    failures = compare_counts(current, baseline)
    if failures:
        print("python lint ratchet failed:")
        for failure in failures:
            print(" -", failure)
        return 1
    total = sum(current.values())
    base_total = sum(baseline.values())
    print(f"python lint ratchet ok: {total} violation(s) within baseline ({base_total} baselined)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
