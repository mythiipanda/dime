import json
import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
ANALYST = ROOT / "backend" / "analyst"
STRICT_CONFIG = ANALYST / "tsconfig.strict.json"
BASELINE = SCRIPT.with_name("ts_strictness_baseline.json")
ERROR_LINE = re.compile(r"^([\w./-]+\.ts)\(\d+,\d+\): error TS\d+")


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
                f"{name}: {count} strictness error(s) in a file with no baseline entry; fix them or stop introducing indexed-access/optional-property sloppiness"
            )
        elif count > base:
            failures.append(
                f"{name}: strictness errors grew from ratchet baseline {base} to {count}; the count may only shrink"
            )
    return failures


def run_tsc():
    if not STRICT_CONFIG.exists():
        raise SystemExit(f"missing {STRICT_CONFIG.relative_to(ROOT)}")
    local_tsc = ANALYST / "node_modules" / ".bin" / "tsc"
    if not local_tsc.exists():
        raise SystemExit("backend/analyst/node_modules is missing; run npm ci --ignore-scripts in backend/analyst first")
    result = subprocess.run(
        [str(local_tsc), "-p", "tsconfig.strict.json"],
        cwd=ANALYST,
        capture_output=True,
        text=True,
    )
    return result.stdout + result.stderr


def load_baseline(path=BASELINE):
    raw = json.loads(path.read_text(encoding="utf-8"))
    files = raw.get("files")
    if not isinstance(files, dict):
        raise ValueError("ts_strictness baseline must hold a files object")
    return {str(name): int(count) for name, count in files.items()}


def write_baseline(counts, path=BASELINE):
    payload = {"files": {name: counts[name] for name in sorted(counts)}}
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


SELF_TEST_OUTPUT = """alpha.ts(3,11): error TS2532: Object is possibly 'undefined'.
alpha.ts(9,5): error TS18048: 'x' is possibly 'undefined'.
beta.ts(1,1): error TS2345: Argument of type 'string | undefined' is not assignable.
  Type 'undefined' is not assignable to type 'string'.
not-an-error-line.ts but no location
"""


def self_test():
    failures = []
    counts = parse_error_counts(SELF_TEST_OUTPUT)
    if counts != {"alpha.ts": 2, "beta.ts": 1}:
        failures.append(f"parser counted {counts}, expected alpha=2 beta=1")
    grown = compare_counts({"alpha.ts": 3}, {"alpha.ts": 2})
    if len(grown) != 1 or "grew from ratchet baseline 2 to 3" not in grown[0]:
        failures.append(f"compare_counts missed a grown file: {grown}")
    novel = compare_counts({"gamma.ts": 1}, {"alpha.ts": 2})
    if len(novel) != 1 or "no baseline entry" not in novel[0]:
        failures.append(f"compare_counts missed a new file: {novel}")
    shrunk = compare_counts({"alpha.ts": 1}, {"alpha.ts": 2})
    if shrunk:
        failures.append(f"compare_counts flagged a shrinkage: {shrunk}")
    clean = compare_counts({}, {"alpha.ts": 2})
    if clean:
        failures.append(f"compare_counts flagged an empty current run: {clean}")
    if failures:
        for failure in failures:
            print("FAIL ts_strictness_gate self-test:", failure)
        return 1
    print("PASS ts_strictness_gate self-test cases")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    current = parse_error_counts(run_tsc())
    if "--write-baseline" in argv:
        payload = write_baseline(current)
        total = sum(payload["files"].values())
        print(f"wrote {BASELINE.relative_to(ROOT)} with {total} error(s) across {len(payload['files'])} file(s)")
        return 0
    baseline = load_baseline()
    failures = compare_counts(current, baseline)
    if failures:
        print("ts strictness ratchet failed:")
        for failure in failures:
            print(" -", failure)
        return 1
    total = sum(current.values())
    base_total = sum(baseline.values())
    print(
        f"ts strictness ratchet passed: {total} error(s) across {len(current)} file(s), baseline holds {base_total}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
