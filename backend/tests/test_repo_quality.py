import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import yaml

import repo_quality

ROOT = Path(__file__).resolve().parents[2]


def test_workflow_uses_one_aggregating_repo_quality_step():
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "repo-quality.yml").read_text(encoding="utf-8"))
    steps = workflow["jobs"]["agent-text"]["steps"]
    run_steps = [step for step in steps if "run" in step]
    assert [step["name"] for step in run_steps] == [
        "Install the python quality toolchain",
        "Run all repo-quality checks and aggregate violations",
    ]
    assert "uv pip install --system -q -r backend/requirements.txt -r backend/requirements-test.txt" in run_steps[0]["run"]
    assert run_steps[1]["run"] == "python backend/scripts/repo_quality.py"


def test_check_inventory_preserves_scanner_and_self_test_coverage():
    scripts = [Path(command[1]).relative_to(repo_quality.ROOT).as_posix() for _, command in repo_quality.CHECKS]
    assert len(repo_quality.CHECKS) == 32
    assert scripts.count("backend/scripts/design_lint.py") == 2
    assert scripts.count("backend/scripts/prose_lint.py") == 2
    assert scripts.count("backend/scripts/no_comments.py") == 2
    assert scripts.count("backend/scripts/no_conflict_markers.py") == 2
    assert scripts.count("backend/scripts/ts_deadcode_scan.py") == 2
    assert scripts.count("backend/scripts/api_contract_parity.py") == 2
    assert scripts.count("backend/scripts/dependency_hermeticity.py") == 2
    assert scripts.count("backend/scripts/repo_policy.py") == 2
    assert scripts.count("backend/scripts/runtime_proof_matrix.py") == 2
    assert scripts.count("backend/scripts/test_discovery.py") == 2
    assert scripts.count("backend/scripts/artifact_catalog_parity.py") == 2
    assert scripts.count("backend/scripts/python_lint_gate.py") == 2
    assert scripts.count("backend/scripts/python_typing_gate.py") == 2
    for required in [
        "scripts/pr_hygiene.py",
        "scripts/gate.py",
        "backend/scripts/markdown_links.py",
        "backend/scripts/ts_strictness_gate.py",
        "backend/scripts/deadcode_scan.py",
        "backend/scripts/repo_quality.py",
    ]:
        assert required in scripts


def test_independent_failure_fixture_runs_every_check_and_preserves_both_outputs():
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        first = root / "first.py"
        passing = root / "passing.py"
        second = root / "second.py"
        first.write_text("print('first violation fixture')\nraise SystemExit(7)\n", encoding="utf-8")
        passing.write_text("print('passing fixture')\n", encoding="utf-8")
        second.write_text("print('second violation fixture')\nraise SystemExit(3)\n", encoding="utf-8")
        checks = [
            ("first failure", [sys.executable, str(first)]),
            ("passing middle", [sys.executable, str(passing)]),
            ("second failure", [sys.executable, str(second)]),
        ]
        results = repo_quality.run_checks(checks, runner=repo_quality.execute, emit=False)
    assert [row["name"] for row in results] == ["first failure", "passing middle", "second failure"]
    assert [row["exit_code"] for row in results] == [7, 0, 3]
    assert results[0]["output"] == "first violation fixture\n"
    assert results[1]["output"] == "passing fixture\n"
    assert results[2]["output"] == "second violation fixture\n"
    assert repo_quality.exit_code(results) == 1


def test_emit_reports_all_violations_in_one_summary(capsys):
    outputs = {
        "first": SimpleNamespace(returncode=7, stdout="first body\n"),
        "second": SimpleNamespace(returncode=3, stdout="second body\n"),
    }
    calls = []

    def runner(command):
        calls.append(command)
        return outputs[command[-1]]

    checks = [
        ("first", ["python", "first"]),
        ("middle", ["python", "middle"]),
        ("second", ["python", "second"]),
    ]

    def passing_runner(command):
        if command[-1] == "middle":
            calls.append(command)
            return SimpleNamespace(returncode=0, stdout="middle body\n")
        return runner(command)

    results = repo_quality.run_checks(checks, runner=passing_runner, emit=True)
    out = capsys.readouterr().out
    assert calls == [["python", "first"], ["python", "middle"], ["python", "second"]]
    assert "first body\n" in out
    assert "middle body\n" in out
    assert "second body\n" in out
    assert "FAIL repo-quality aggregated violation summary:\nFAIL first: exit 7\nFAIL second: exit 3\n" in out
    assert out.index("first body") < out.index("second body") < out.index("FAIL repo-quality aggregated violation summary:")
    assert repo_quality.exit_code(results) == 1


def test_runner_oserror_is_aggregated_instead_of_crashing():
    def runner(command):
        raise OSError("missing executable")

    results = repo_quality.run_checks([("broken", ["definitely-missing"])], runner=runner, emit=False)
    assert len(results) == 1
    assert results[0]["exit_code"] == 2
    assert "missing executable" in results[0]["output"]
    assert repo_quality.exit_code(results) == 1


def test_self_test_proves_aggregation_fixture(capsys):
    assert repo_quality.self_test() == 0
    assert capsys.readouterr().out == "PASS repo-quality aggregation self-test executes independent failures in one run\n"


def test_cli_self_test_exits_zero():
    result = subprocess.run(
        [sys.executable, str(ROOT / "backend" / "scripts" / "repo_quality.py"), "--self-test"],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0
    assert result.stdout == "PASS repo-quality aggregation self-test executes independent failures in one run\n"
