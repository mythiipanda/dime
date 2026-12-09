import json
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

from scripts.mutation_lane import (
    CATALOG_PATH,
    KINDS,
    LANE_FILES,
    ROOT,
    execute_mutation_cycle,
    lane_specs,
    load_catalog,
    run_self_test,
    summarize,
    validate_catalog,
)

EXPECTED_MUTANT_IDS = [
    "va-const-money-expand-threshold",
    "va-comp-percent-range-upper",
    "va-tolerance-payroll-margin",
    "va-const-rounding-band",
    "va-cond-raw-dashdot",
    "fp-comp-cap-tax-ordering",
    "fp-arith-apron-room",
    "fp-cond-roster-completeness",
    "fp-comp-payroll-positive",
    "fp-comp-payroll-semantics",
    "psa-comp-rejection-cap",
    "psa-comp-stalled-signature",
    "psa-const-flag-cap",
    "psa-comp-zero-evidence",
    "psa-comp-resubmission-cap",
    "cr-const-low-tier-cushion",
    "cr-arith-high-tier",
    "cr-comp-lowmax-tier",
    "cr-comp-transition-window",
    "cr-tolerance-nearest-thousand",
    "cr-arith-witness-high-tier",
    "tl-const-tpe-cushion",
    "tl-comp-stepien-window",
    "tl-comp-bird-raise",
    "tl-const-weekday-cutoff",
    "tl-cond-tpe-cushion-active",
    "vc-cond-empty-rows-not-success",
    "vc-cond-team-bearing-scope",
    "vc-cond-partial-claim-facets",
    "vc-cond-season-bearing-scope",
    "vc-cond-entity-bearing-scope",
]

LANE_ID_PREFIXES = {
    "verify-answer": "va-",
    "verify-capitulation": "vc-",
    "fastpath": "fp-",
    "pi-submit-audit": "psa-",
    "cap-rules": "cr-",
    "trade-legality": "tl-",
}


def test_catalog_loads_exact_expected_mutants_in_order():
    mutants = load_catalog()
    assert [m["id"] for m in mutants] == EXPECTED_MUTANT_IDS
    assert len(mutants) == 31


def test_catalog_has_no_validation_problems_against_real_sources():
    mutants = load_catalog()
    assert validate_catalog(ROOT, mutants) == []


def test_catalog_lane_coverage_and_kinds():
    mutants = load_catalog()
    lanes = {m["lane"] for m in mutants}
    assert lanes == set(LANE_FILES), f"every lane must carry mutants: {sorted(set(LANE_FILES) - lanes)}"
    kinds = {m["kind"] for m in mutants}
    assert kinds <= set(KINDS)
    for kind in ("constant-perturbation", "comparator-inversion", "condition-removal"):
        assert kind in kinds, f"catalog must exercise {kind}"
    counts = {lane: sum(1 for m in mutants if m["lane"] == lane) for lane in sorted(lanes)}
    assert counts == {
        "cap-rules": 6,
        "fastpath": 5,
        "pi-submit-audit": 5,
        "trade-legality": 5,
        "verify-answer": 5,
        "verify-capitulation": 5,
    }


def test_catalog_id_prefixes_match_lane_and_targets_exist():
    mutants = load_catalog()
    for mutant in mutants:
        assert mutant["id"].startswith(LANE_ID_PREFIXES[mutant["lane"]])
        assert mutant["file"] == LANE_FILES[mutant["lane"]]
        assert (ROOT / mutant["file"]).is_file()
        assert mutant["find"] != mutant["replace"]
        assert len(mutant["rationale"]) > 20


def test_every_find_string_occurs_exactly_once_in_target():
    mutants = load_catalog()
    for mutant in mutants:
        text = (ROOT / mutant["file"]).read_text()
        count = text.count(mutant["find"])
        assert count == 1, f"{mutant['id']}: {count} occurrences"


def test_lane_specs_cover_every_lane_and_reference_real_tests():
    specs = lane_specs()
    assert sorted(specs) == sorted(LANE_FILES)
    for lane, spec in specs.items():
        test_cmd = spec["test"]
        referenced = [part for part in test_cmd if part.endswith((".mjs", ".py"))]
        assert referenced, f"{lane} lane runs no test files"
        for rel in referenced:
            assert (spec["cwd"] / rel).is_file(), f"{lane} references missing test {rel}"
    ts_lanes = ["verify-answer", "verify-capitulation", "fastpath", "pi-submit-audit"]
    for lane in ts_lanes:
        assert specs[lane]["build"] is not None, f"{lane} mutates TypeScript and must rebuild dist"
    assert specs["cap-rules"]["build"] is None
    assert specs["trade-legality"]["build"] is None


def test_execute_mutation_cycle_kills_detectable_mutant_and_restores(tmp_path):
    module = tmp_path / "calc.py"
    original = "def f(x):\n    return x > 5\n"
    module.write_text(original)
    tests = tmp_path / "test_calc.py"
    tests.write_text(
        "from calc import f\n\n"
        "def test_boundary():\n"
        "    assert f(5) is False\n"
        "    assert f(6) is True\n")
    command = [sys.executable, "-m", "pytest", "-q", "--no-header", "-x",
               "-p", "no:cacheprovider", "test_calc.py"]
    outcome = execute_mutation_cycle(module, "return x > 5", "return x >= 5", [(command, tmp_path)], 120)
    assert outcome["status"] == "killed"
    assert module.read_text() == original


def test_execute_mutation_cycle_marks_uncovered_mutant_survived(tmp_path):
    module = tmp_path / "calc.py"
    original = "def f(x):\n    if x > 1000:\n        return x * 2\n    return x + 1\n"
    module.write_text(original)
    tests = tmp_path / "test_calc.py"
    tests.write_text(
        "from calc import f\n\n"
        "def test_low():\n"
        "    assert f(1) == 2\n")
    command = [sys.executable, "-m", "pytest", "-q", "--no-header", "-x",
               "-p", "no:cacheprovider", "test_calc.py"]
    outcome = execute_mutation_cycle(module, "return x * 2", "return x * 3", [(command, tmp_path)], 120)
    assert outcome["status"] == "survived"
    assert module.read_text() == original


def test_execute_mutation_cycle_errors_when_find_not_unique(tmp_path):
    module = tmp_path / "calc.py"
    module.write_text("x = 1\ny = 1\n")
    outcome = execute_mutation_cycle(module, "1", "2", [], 10)
    assert outcome["status"] == "error"
    assert outcome["detail"] == "find string not unique in target"
    assert module.read_text() == "x = 1\ny = 1\n"


def test_execute_mutation_cycle_timeout_counts_as_killed(tmp_path):
    module = tmp_path / "calc.py"
    module.write_text("value = 1\n")
    command = [sys.executable, "-c", "import time; time.sleep(30)"]
    outcome = execute_mutation_cycle(module, "value = 1", "value = 2", [(command, tmp_path)], 1)
    assert outcome["status"] == "killed"
    assert outcome["detail"] == "timeout"
    assert module.read_text() == "value = 1\n"


def test_self_test_passes_against_fixture():
    outcome = run_self_test()
    assert outcome == {"ok": True, "detail": ""}


def test_summarize_exact_partitioning():
    results = [
        {"id": "a", "status": "killed"},
        {"id": "b", "status": "survived"},
        {"id": "c", "status": "survived"},
        {"id": "d", "status": "error"},
    ]
    summary = summarize(results)
    assert summary == {
        "total": 4,
        "killed": 1,
        "survived": 2,
        "errored": 1,
        "killed_ids": ["a"],
        "survived_ids": ["b", "c"],
        "errored_ids": ["d"],
    }


def test_validate_catalog_rejects_duplicate_ids_and_bad_kinds():
    mutant = dict(load_catalog()[0])
    problems = validate_catalog(ROOT, [mutant, dict(mutant)])
    assert "duplicate mutant ids in catalog" in problems
    bad = dict(mutant, id="x-bad", kind="wildcard")
    problems = validate_catalog(ROOT, [bad])
    assert any("unknown kind" in problem for problem in problems)
    bad_lane = dict(mutant, id="x-lane", lane="nowhere")
    problems = validate_catalog(ROOT, [bad_lane])
    assert any("unknown lane" in problem for problem in problems)


def test_cli_validate_only_and_self_test_exit_zero():
    script = ROOT / "backend" / "scripts" / "mutation_lane.py"
    validate = subprocess.run(
        [sys.executable, str(script), "--validate-only"],
        capture_output=True, text=True, timeout=60)
    assert validate.returncode == 0
    assert "31 mutants across 6 lanes" in validate.stdout
    self_test = subprocess.run(
        [sys.executable, str(script), "--self-test"],
        capture_output=True, text=True, timeout=180)
    assert self_test.returncode == 0
    assert "self-test passed" in self_test.stdout


def test_catalog_file_is_valid_json_with_mutants_key():
    payload = json.loads(CATALOG_PATH.read_text())
    assert sorted(payload.keys()) == ["mutants"]
    assert isinstance(payload["mutants"], list)
