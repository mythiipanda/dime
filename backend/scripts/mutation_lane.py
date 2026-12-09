import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ANALYST = ROOT / "backend" / "analyst"
CATALOG_PATH = Path(__file__).with_name("mutation_catalog.json")
KINDS = (
    "constant-perturbation",
    "comparator-inversion",
    "tolerance-perturbation",
    "condition-removal",
    "arithmetic-perturbation",
)
LANE_FILES = {
    "verify-answer": "backend/analyst/verify-answer.ts",
    "verify-capitulation": "backend/analyst/verify-capitulation.ts",
    "fastpath": "backend/analyst/fastpath.ts",
    "pi-submit-audit": "backend/analyst/pi-submit-audit.ts",
    "cap-rules": "backend/shared/tools/cap_rules.py",
    "trade-legality": "backend/shared/tools/league/trade_legality.py",
}


def lane_specs():
    node = shutil.which("node") or "node"
    npm = shutil.which("npm") or "npm"
    ts_build = [npm, "run", "build"]
    return {
        "verify-answer": {
            "build": ts_build,
            "build_cwd": ANALYST,
            "test": [node, "--test",
                     "test/verify-semantic.test.mjs",
                     "test/verify-numeric-matrix.test.mjs",
                     "test/verify-answer-property.test.mjs"],
            "cwd": ANALYST,
        },
        "verify-capitulation": {
            "build": ts_build,
            "build_cwd": ANALYST,
            "test": [node, "--test", "test/capitulation-audit.test.mjs"],
            "cwd": ANALYST,
        },
        "fastpath": {
            "build": ts_build,
            "build_cwd": ANALYST,
            "test": [node, "--test",
                     "test/fastpath-capsheet.test.mjs",
                     "test/fastpath-preaudit.test.mjs",
                     "test/fastpath-tier0-hardening.test.mjs",
                     "test/fastpath-population-completeness.test.mjs"],
            "cwd": ANALYST,
        },
        "pi-submit-audit": {
            "build": ts_build,
            "build_cwd": ANALYST,
            "test": [node, "--test",
                     "test/fastpath-preaudit.test.mjs",
                     "test/omission-classes.test.mjs"],
            "cwd": ANALYST,
        },
        "cap-rules": {
            "build": None,
            "build_cwd": None,
            "test": [sys.executable, "-m", "pytest", "-q", "--no-header", "-x",
                     "-p", "no:cacheprovider",
                     "backend/tests/test_cap_rules.py",
                     "backend/tests/test_cap_rules_witnesses.py"],
            "cwd": ROOT,
        },
        "trade-legality": {
            "build": None,
            "build_cwd": None,
            "test": [sys.executable, "-m", "pytest", "-q", "--no-header", "-x",
                     "-p", "no:cacheprovider",
                     "backend/tests/test_trade_legality.py",
                     "backend/tests/test_trade_legality_oracle_props.py"],
            "cwd": ROOT,
        },
    }


def load_catalog(path=None):
    catalog_path = Path(path) if path else CATALOG_PATH
    return json.loads(catalog_path.read_text())["mutants"]


def validate_catalog(root, mutants):
    problems = []
    ids = [m["id"] for m in mutants]
    if len(ids) != len(set(ids)):
        problems.append("duplicate mutant ids in catalog")
    for mutant in mutants:
        for field in ("id", "lane", "file", "kind", "find", "replace", "rationale"):
            if field not in mutant:
                problems.append(f"{mutant.get('id', '?')}: missing field {field}")
        if mutant.get("kind") not in KINDS:
            problems.append(f"{mutant['id']}: unknown kind {mutant.get('kind')}")
        if mutant.get("lane") not in LANE_FILES:
            problems.append(f"{mutant['id']}: unknown lane {mutant.get('lane')}")
            continue
        expected_file = LANE_FILES[mutant["lane"]]
        if mutant.get("file") != expected_file:
            problems.append(f"{mutant['id']}: file {mutant.get('file')} does not match lane file {expected_file}")
        target = root / mutant.get("file", "")
        if not target.is_file():
            problems.append(f"{mutant['id']}: target file missing")
            continue
        text = target.read_text()
        count = text.count(mutant.get("find", "\x00"))
        if count != 1:
            problems.append(f"{mutant['id']}: find string occurs {count} times, need exactly 1")
        if mutant.get("find") == mutant.get("replace"):
            problems.append(f"{mutant['id']}: find and replace are identical")
    return problems


def run_command(command, cwd, timeout):
    start = time.monotonic()
    try:
        result = subprocess.run(
            command, cwd=cwd, timeout=timeout,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        return result.returncode, time.monotonic() - start, False, result.stdout[-3000:]
    except subprocess.TimeoutExpired:
        return -1, time.monotonic() - start, True, ""


def execute_mutation_cycle(target, find, replace, commands, timeout):
    target = Path(target)
    original = target.read_text()
    if original.count(find) != 1:
        return {"status": "error", "detail": "find string not unique in target", "duration_s": 0.0}
    target.write_text(original.replace(find, replace, 1))
    duration = 0.0
    try:
        for command, cwd in commands:
            code, elapsed, timed_out, tail = run_command(command, cwd, timeout)
            duration += elapsed
            if timed_out:
                return {"status": "killed", "detail": "timeout", "duration_s": duration}
            if code != 0:
                return {"status": "killed", "detail": tail[-1500:], "duration_s": duration}
        return {"status": "survived", "detail": "", "duration_s": duration}
    finally:
        target.write_text(original)


def lane_commands(spec):
    commands = []
    if spec["build"]:
        commands.append((spec["build"], spec["build_cwd"]))
    commands.append((spec["test"], spec["cwd"]))
    return commands


def run_mutant(spec, mutant, timeout):
    target = ROOT / mutant["file"]
    outcome = execute_mutation_cycle(target, mutant["find"], mutant["replace"], lane_commands(spec), timeout)
    return {
        "id": mutant["id"],
        "lane": mutant["lane"],
        "kind": mutant["kind"],
        "file": mutant["file"],
        "status": outcome["status"],
        "duration_s": round(outcome["duration_s"], 2),
        "detail": outcome["detail"],
    }


def rebuild_typescript_lanes(specs):
    first = next(iter(specs.values()), None)
    if first and first["build"]:
        run_command(first["build"], first["build_cwd"], 300)


def run_lanes(mutants, lane_filter, mutant_filter, timeout, progress=True):
    specs = lane_specs()
    selected = [m for m in mutants
                if (lane_filter is None or m["lane"] == lane_filter)
                and (mutant_filter is None or m["id"] == mutant_filter)]
    results = []
    touched_ts = False
    for index, mutant in enumerate(selected, 1):
        if progress:
            print(f"[{index}/{len(selected)}] {mutant['id']} ({mutant['lane']})", flush=True)
        result = run_mutant(specs[mutant["lane"]], mutant, timeout)
        if mutant["file"].endswith(".ts"):
            touched_ts = True
        results.append(result)
        if progress:
            print(f"    {result['status']} in {result['duration_s']}s", flush=True)
    if touched_ts:
        rebuild_typescript_lanes(specs)
    return results


def summarize(results):
    killed = [r for r in results if r["status"] == "killed"]
    survived = [r for r in results if r["status"] == "survived"]
    errored = [r for r in results if r["status"] == "error"]
    return {
        "total": len(results),
        "killed": len(killed),
        "survived": len(survived),
        "errored": len(errored),
        "killed_ids": [r["id"] for r in killed],
        "survived_ids": [r["id"] for r in survived],
        "errored_ids": [r["id"] for r in errored],
    }


def write_report(results, out_path):
    payload = {"summary": summarize(results), "results": results}
    Path(out_path).write_text(json.dumps(payload, indent=2) + "\n")
    return payload


SELF_TEST_MODULE = (
    "def score_band(value):\n"
    "    if value > 100:\n"
    "        return value * 2\n"
    "    return value + 7\n"
)
SELF_TEST_TESTS = (
    "from calc import score_band\n"
    "\n"
    "def test_low_band():\n"
    "    assert score_band(10) == 17\n"
    "\n"
    "def test_boundary():\n"
    "    assert score_band(100) == 107\n"
)


def run_self_test():
    with tempfile.TemporaryDirectory() as tmp:
        tmpdir = Path(tmp)
        module = tmpdir / "calc.py"
        tests = tmpdir / "test_calc.py"
        module.write_text(SELF_TEST_MODULE)
        tests.write_text(SELF_TEST_TESTS)
        command = [sys.executable, "-m", "pytest", "-q", "--no-header", "-x",
                   "-p", "no:cacheprovider", "test_calc.py"]
        baseline_code, _elapsed, _timed_out, _tail = run_command(command, tmpdir, 120)
        if baseline_code != 0:
            return {"ok": False, "detail": "self-test fixture baseline does not pass"}
        killed = execute_mutation_cycle(
            module, "if value > 100:", "if value >= 100:", [(command, tmpdir)], 120)
        survived = execute_mutation_cycle(
            module, "return value * 2", "return value * 3", [(command, tmpdir)], 120)
        restored = module.read_text() == SELF_TEST_MODULE
        problems = []
        if killed["status"] != "killed":
            problems.append(f"boundary mutant classified {killed['status']}, expected killed")
        if survived["status"] != "survived":
            problems.append(f"unexercised-branch mutant classified {survived['status']}, expected survived")
        if not restored:
            problems.append("target file was not restored byte-identically")
        return {"ok": not problems, "detail": "; ".join(problems)}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Scoped mutation-testing lane runner")
    parser.add_argument("--lane", default=None)
    parser.add_argument("--mutant", default=None)
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--out", default=None)
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args(argv)
    if args.self_test:
        outcome = run_self_test()
        if outcome["ok"]:
            print("mutation harness self-test passed: seeded killed and survived mutants classified exactly, files restored")
            return 0
        print(f"mutation harness self-test FAILED: {outcome['detail']}")
        return 1
    mutants = load_catalog()
    problems = validate_catalog(ROOT, mutants)
    if problems:
        print("mutation catalog invalid:")
        for problem in problems:
            print(" -", problem)
        return 1
    if args.validate_only:
        print(f"mutation catalog valid: {len(mutants)} mutants across {len(LANE_FILES)} lanes")
        return 0
    results = run_lanes(mutants, args.lane, args.mutant, args.timeout)
    payload = {"summary": summarize(results), "results": results}
    summary = payload["summary"]
    print(f"killed {summary['killed']}/{summary['total']}, "
          f"survived {summary['survived']}, errored {summary['errored']}")
    for result in results:
        if result["status"] == "survived":
            print(f" SURVIVED {result['id']} ({result['kind']}) in {result['file']}")
    if args.out:
        write_report(results, args.out)
        print(f"report written to {args.out}")
    if summary["errored"] > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
