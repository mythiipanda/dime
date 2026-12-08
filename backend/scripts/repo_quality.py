import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]


def check(name, script, *args):
    return name, [sys.executable, str(ROOT / script), *args]


CHECKS = (
    check("Reject stale repeated cleanup diffs", "scripts/pr_hygiene.py"),
    check("Enforce design-system constraints", "backend/scripts/design_lint.py"),
    check("Prove the design-system scanner still detects violations", "backend/scripts/design_lint.py", "--self-test"),
    check("Reject broken markdown links", "backend/scripts/markdown_links.py"),
    check("Enforce banned copy vocabulary", "backend/scripts/prose_lint.py"),
    check("Prove the prose scanner still detects violations", "backend/scripts/prose_lint.py", "--self-test"),
    check("Enforce the zero-comment rule", "backend/scripts/no_comments.py"),
    check("Prove the zero-comment scanner still detects violations", "backend/scripts/no_comments.py", "--self-test"),
    check("Reject leftover merge-conflict markers", "backend/scripts/no_conflict_markers.py"),
    check("Prove the marker scanner still detects violations", "backend/scripts/no_conflict_markers.py", "--self-test"),
    check("Enforce repo hygiene gates", "scripts/gate.py"),
    check("Prove the TypeScript strictness ratchet still detects violations", "backend/scripts/ts_strictness_gate.py", "--self-test"),
    check("Reject provably dead shared functions", "backend/scripts/deadcode_scan.py"),
    check("Reject new TypeScript and React dead code", "backend/scripts/ts_deadcode_scan.py"),
    check("Prove the TypeScript dead-code scanner still detects violations", "backend/scripts/ts_deadcode_scan.py", "--self-test"),
    check("Enforce API contract parity", "backend/scripts/api_contract_parity.py"),
    check("Prove the API parity scanner still parses routes", "backend/scripts/api_contract_parity.py", "--self-test"),
    check("Enforce dependency lockfile hermeticity", "backend/scripts/dependency_hermeticity.py"),
    check("Prove the dependency hermeticity scanner still detects drift", "backend/scripts/dependency_hermeticity.py", "--self-test"),
    check("Enforce repo policy on secrets, pi-* immutability and retired architecture", "backend/scripts/repo_policy.py"),
    check("Prove the repo-policy scanner still detects violations", "backend/scripts/repo_policy.py", "--self-test"),
    check("Enforce the runtime proof matrix", "backend/scripts/runtime_proof_matrix.py"),
    check("Prove the runtime matrix scanner still detects gaps", "backend/scripts/runtime_proof_matrix.py", "--self-test"),
    check("Enforce complete unit-test discovery", "backend/scripts/test_discovery.py"),
    check("Prove the test-discovery scanner still validates globs", "backend/scripts/test_discovery.py", "--self-test"),
    check("Enforce artifact catalog parity", "backend/scripts/artifact_catalog_parity.py"),
    check("Prove the artifact catalog scanner still detects drift", "backend/scripts/artifact_catalog_parity.py", "--self-test"),
    check("Enforce the repo-wide ruff lint ratchet", "backend/scripts/python_lint_gate.py"),
    check("Prove the ruff lint ratchet still detects violations", "backend/scripts/python_lint_gate.py", "--self-test"),
    check("Enforce mypy strict on the cap and signing money path", "backend/scripts/python_typing_gate.py"),
    check("Prove the typing ratchet still detects violations", "backend/scripts/python_typing_gate.py", "--self-test"),
    check("Prove repo-quality aggregation reports independent failures", "backend/scripts/repo_quality.py", "--self-test"),
)


def execute(command):
    return subprocess.run(
        command,
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


def run_checks(checks=CHECKS, runner=execute, emit=True):
    results = []
    for name, command in checks:
        if emit:
            print(f"::group::{name}", flush=True)
        try:
            completed = runner(command)
            output = completed.stdout or ""
            exit_code = completed.returncode
        except OSError as error:
            output = f"runner failed: {error}"
            exit_code = 2
        if emit and output:
            print(output, end="" if output.endswith("\n") else "\n", flush=True)
        if emit:
            print("::endgroup::", flush=True)
        results.append({
            "name": name,
            "command": command,
            "exit_code": exit_code,
            "output": output,
        })
    failures = [row for row in results if row["exit_code"] != 0]
    if emit:
        for row in failures:
            print(f"::error title={row['name']}::check exited {row['exit_code']}")
        if failures:
            print("FAIL repo-quality aggregated violation summary:")
            for row in failures:
                print(f"FAIL {row['name']}: exit {row['exit_code']}")
        else:
            print(f"PASS {len(results)} repo-quality check(s)")
    return results


def exit_code(results):
    return 1 if any(row["exit_code"] != 0 for row in results) else 0


def self_test():
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        first = root / "first.py"
        second = root / "second.py"
        passing = root / "passing.py"
        first.write_text("print('first independent violation')\nraise SystemExit(7)\n", encoding="utf-8")
        second.write_text("print('second independent violation')\nraise SystemExit(3)\n", encoding="utf-8")
        passing.write_text("print('passing check output')\n", encoding="utf-8")
        checks = (
            ("first fixture", [sys.executable, str(first)]),
            ("passing fixture", [sys.executable, str(passing)]),
            ("second fixture", [sys.executable, str(second)]),
        )
        results = run_checks(checks, runner=execute, emit=False)
    if len(results) != 3 or [row["exit_code"] for row in results] != [7, 0, 3]:
        print("FAIL repo-quality self-test did not execute every independent check")
        return 1
    if "first independent violation" not in results[0]["output"] or "second independent violation" not in results[2]["output"]:
        print("FAIL repo-quality self-test did not preserve both violation outputs")
        return 1
    if exit_code(results) != 1:
        print("FAIL repo-quality self-test did not aggregate failures into a failing result")
        return 1
    print("PASS repo-quality aggregation self-test executes independent failures in one run")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    return exit_code(run_checks())


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
