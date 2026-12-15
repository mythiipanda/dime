import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
CONFIG = ROOT / "backend" / "mypy.ini"
BASELINE = SCRIPT.with_name("python_typing_baseline.json")
MONEY_PATH_FILES = (
    "backend/shared/tools/cap_rules.py",
    "backend/shared/tools/hard_cap_fsm.py",
    "backend/shared/tools/signing_rules.py",
    "backend/shared/tools/signing_contract_rules.py",
    "backend/shared/tools/league/trade_legality.py",
    "backend/shared/tools/league/cap_scenario.py",
)
ERROR_LINE = re.compile(r"^([\w./-]+\.py):(\d+): error")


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
                f"{name}: {count} mypy strict error(s) in a money-path file with no baseline entry; fix the typing instead of introducing debt"
            )
        elif count > base:
            failures.append(
                f"{name}: mypy strict errors grew from ratchet baseline {base} to {count}; the count may only shrink"
            )
    return failures


def run_mypy(files=MONEY_PATH_FILES):
    if not CONFIG.exists():
        raise SystemExit(f"missing {CONFIG.relative_to(ROOT)}")
    missing = [name for name in files if not (ROOT / name).exists()]
    if missing:
        raise SystemExit(f"money-path files missing: {', '.join(missing)}")
    result = subprocess.run(
        [sys.executable, "-m", "mypy", "--config-file", str(CONFIG), *files],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if "No module named mypy" in result.stderr:
        raise SystemExit("mypy is not installed for this python; refusing to vacuously pass")
    return result.stdout + result.stderr


def load_baseline(path=BASELINE):
    raw = json.loads(path.read_text(encoding="utf-8"))
    files = raw.get("files")
    if not isinstance(files, dict):
        raise ValueError("python typing baseline must hold a files object")
    return {str(name): int(count) for name, count in files.items()}


def write_baseline(counts, path=BASELINE):
    payload = {"files": {name: counts[name] for name in sorted(counts)}}
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


SELF_TEST_OUTPUT = """backend/alpha.py:3: error: Incompatible types in assignment [assignment]
backend/alpha.py:9: error: Missing type arguments for generic type "dict"  [type-arg]
backend/alpha.py:9: note: some note line
backend/beta.py:1: error: Call to untyped function "x" in typed context  [no-untyped-call]
Found 3 errors in 2 files (checked 2 source files)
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
    with tempfile.TemporaryDirectory() as tmp:
        bad = Path(tmp) / "bad_money.py"
        bad.write_text("def f(x: int) -> int:\n    return x + 'oops'\n", encoding="utf-8")
        probe = subprocess.run(
            [sys.executable, "-m", "mypy", "--strict", str(bad)],
            capture_output=True, text=True, cwd=tmp,
        )
        if "No module named mypy" in probe.stderr:
            failures.append("mypy is not installed for this python — install requirements-test before trusting the typing gate")
        elif not parse_error_counts(probe.stdout + probe.stderr):
            failures.append("mypy probe failed to flag a deliberately broken file")
    if failures:
        for failure in failures:
            print("FAIL python_typing_gate self-test:", failure)
        return 1
    print("PASS python_typing_gate self-test cases")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    current = parse_error_counts(run_mypy())
    if "--write-baseline" in argv:
        payload = write_baseline(current)
        total = sum(payload["files"].values())
        print(f"wrote {BASELINE.relative_to(ROOT)} with {total} error(s) across {len(payload['files'])} file(s)")
        return 0
    baseline = load_baseline()
    failures = compare_counts(current, baseline)
    if failures:
        print("python typing ratchet failed:")
        for failure in failures:
            print(" -", failure)
        print()
        print("rerun `python -m mypy --config-file backend/mypy.ini` on the money-path files for details")
        return 1
    total = sum(current.values())
    base_total = sum(baseline.values())
    print(f"python typing ratchet ok: {total} strict error(s) within baseline ({base_total} baselined)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
