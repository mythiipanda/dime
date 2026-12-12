import json
import runpy
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from shared.duration_telemetry import DurationTelemetry

ROOT = Path(__file__).resolve().parents[2]
VERIFY_TEST_FILES = [
    "runtime.test.mjs",
    "policy.test.mjs",
    "analyst.test.mjs",
    "host.test.mjs",
    "submit-answer.test.mjs",
    "verify-answer.test.mjs",
    "uvarc-guard.test.mjs",
    "uvarc-stall.test.mjs",
    "nim-guard.test.mjs",
    "nim-loweff.test.mjs",
    "auto-mirror.test.mjs",
    "control-loop-props.test.mjs",
    "draft-route.test.mjs",
    "generative-props.test.mjs",
    "gzip-json.test.mjs",
    "http-validation-props.test.mjs",
    "retry-classify-props.test.mjs",
    "retry-coord.test.mjs",
    "sql-rerun-route.test.mjs",
    "surrender-audit-property.test.mjs",
    "prompt-map.test.mjs",
    "view-context.test.mjs",
    "construction.test.mjs",
    "fanout-guard.test.mjs",
    "slim-repeat-result.test.mjs",
    "loadskill-idem.test.mjs",
    "schema-hint-slim.test.mjs",
    "cache-stability.test.mjs",
    "cap-steer-text.test.mjs",
    "compile-link-funnel.test.mjs",
    "failure-kind.test.mjs",
    "run-lifecycle.test.mjs",
    "inventory-boot.test.mjs",
    "narrated-submit.test.mjs",
    "retry-schedule.test.mjs",
    "sqlctx-slim.test.mjs",
    "object-store.test.mjs",
    "object-store.property.test.mjs",
    "compile-tool.test.mjs",
    "auto-compile.test.mjs",
    "boards-route.test.mjs",
    "objects-route.test.mjs",
    "route-table.test.mjs",
    "cap-projection-route.test.mjs",
    "persistence.test.mjs",
]


def read_payload(path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_duration_telemetry_success_record_has_exact_schema_and_values(tmp_path):
    target = tmp_path / "duration.json"
    clock_values = iter([10.0, 11.25])
    telemetry = DurationTelemetry(
        target,
        "test-runner",
        clock=lambda: next(clock_values),
        wall_clock=lambda: 1700000000.0,
    )

    with telemetry.measure("test_file", "analyst-verify", "runtime.test.mjs"):
        pass

    assert read_payload(target) == {
        "schema_version": 1,
        "records": [
            {
                "runner": "test-runner",
                "kind": "test_file",
                "suite": "analyst-verify",
                "subject": "runtime.test.mjs",
                "status": "passed",
                "exit_code": 0,
                "started_at": "2023-11-14T22:13:20.000Z",
                "duration_ms": 1250,
            }
        ],
    }


def test_duration_telemetry_records_failure_in_order_and_reraises_system_exit(tmp_path):
    target = tmp_path / "duration.json"
    clock_values = iter([10.0, 10.1, 20.0, 20.25])
    telemetry = DurationTelemetry(
        target,
        "analyst-verify",
        clock=lambda: next(clock_values),
        wall_clock=lambda: 1700000000.0,
    )

    with telemetry.measure("test_file", "analyst-verify", "first.test.mjs"):
        pass
    with pytest.raises(SystemExit) as excinfo:
        with telemetry.measure("test_file", "analyst-verify", "second.test.mjs"):
            raise SystemExit(7)

    assert excinfo.value.code == 7
    records = read_payload(target)["records"]
    assert [row["subject"] for row in records] == ["first.test.mjs", "second.test.mjs"]
    assert [row["status"] for row in records] == ["passed", "failed"]
    assert [row["exit_code"] for row in records] == [0, 7]
    assert [row["duration_ms"] for row in records] == [100, 250]
    assert all(set(row) == {
        "runner", "kind", "suite", "subject", "status", "exit_code", "started_at", "duration_ms"
    } for row in records)


def test_duration_telemetry_write_failure_does_not_change_operation_result(tmp_path, capsys):
    blocker = tmp_path / "blocker"
    blocker.write_text("not a directory", encoding="utf-8")
    clock_values = iter([1.0, 1.001])
    telemetry = DurationTelemetry(
        blocker / "duration.json",
        "test-runner",
        clock=lambda: next(clock_values),
        wall_clock=lambda: 1700000000.0,
    )

    with telemetry.measure("phase", "suite", "operation"):
        result = "completed"

    assert result == "completed"
    assert capsys.readouterr().err.startswith("duration telemetry write failed: ")


def test_duration_record_cli_appends_records_in_exact_order(tmp_path):
    target = tmp_path / "workflow-duration.json"
    script = ROOT / "scripts" / "duration_record.py"
    commands = [
        [sys.executable, str(script), "--path", str(target), "--runner", "github-actions", "--kind", "suite",
         "--suite", "backend-python", "--subject", "shard-0", "--started-ms", "1000", "--finished-ms", "1250",
         "--exit-code", "0"],
        [sys.executable, str(script), "--path", str(target), "--runner", "github-actions", "--kind", "suite",
         "--suite", "frontend-unit", "--subject", "npm-test", "--started-ms", "2000", "--finished-ms", "2100",
         "--exit-code", "3"],
    ]

    results = [subprocess.run(command, capture_output=True, text=True) for command in commands]

    assert [(result.returncode, result.stdout, result.stderr) for result in results] == [(0, "", ""), (0, "", "")]
    assert read_payload(target)["records"] == [
        {
            "runner": "github-actions",
            "kind": "suite",
            "suite": "backend-python",
            "subject": "shard-0",
            "status": "passed",
            "exit_code": 0,
            "started_at": "1970-01-01T00:00:01.000Z",
            "duration_ms": 250,
        },
        {
            "runner": "github-actions",
            "kind": "suite",
            "suite": "frontend-unit",
            "subject": "npm-test",
            "status": "failed",
            "exit_code": 3,
            "started_at": "1970-01-01T00:00:02.000Z",
            "duration_ms": 100,
        },
    ]


def test_verify_emits_exactly_one_ordered_record_per_test_file_without_changing_calls(tmp_path, monkeypatch):
    artifact = tmp_path / "verify-duration.json"
    run_root = tmp_path / "run-root"
    script = ROOT / "backend" / "analyst" / "verify.py"
    calls = []

    def fake_which(name):
        if name in {"node", "npm", "npm.cmd"}:
            return f"/fake/{name}"
        return None

    def fake_run(command, *args, **kwargs):
        calls.append((list(command), kwargs))
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(sys, "argv", [str(script), str(run_root)])
    monkeypatch.setattr(shutil, "which", fake_which)
    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setenv("DIME_DURATION_TELEMETRY", str(artifact))
    artifact.write_text(json.dumps({"schema_version": 1, "records": [{"runner": "stale"}]}) + "\n", encoding="utf-8")

    runpy.run_path(str(script), run_name="__main__")

    records = read_payload(artifact)["records"]
    assert len(records) == 45
    assert [row["subject"] for row in records] == VERIFY_TEST_FILES
    assert [row["runner"] for row in records] == ["analyst-verify"] * 45
    assert [row["kind"] for row in records] == ["test_file"] * 45
    assert [row["suite"] for row in records] == ["analyst-verify"] * 45
    assert [row["status"] for row in records] == ["passed"] * 45
    assert [row["exit_code"] for row in records] == [0] * 45
    assert all(isinstance(row["duration_ms"], int) and row["duration_ms"] >= 0 for row in records)
    assert len(calls) == 54
    assert calls[0][0] == ["/fake/npm", "run", "build"]
    assert calls[1][0] == ["/fake/node", "--check", str(ROOT / "backend" / "analyst" / "dist" / "runtime.js")]


def test_verify_preserves_first_test_failure_and_records_exact_exit(tmp_path, monkeypatch):
    artifact = tmp_path / "verify-duration.json"
    script = ROOT / "backend" / "analyst" / "verify.py"
    calls = []

    def fake_which(name):
        if name in {"node", "npm", "npm.cmd"}:
            return f"/fake/{name}"
        return None

    def fake_run(command, *args, **kwargs):
        calls.append(list(command))
        returncode = 7 if "--test" in command else 0
        return subprocess.CompletedProcess(command, returncode)

    monkeypatch.setattr(sys, "argv", [str(script), str(tmp_path / "run-root")])
    monkeypatch.setattr(shutil, "which", fake_which)
    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setenv("DIME_DURATION_TELEMETRY", str(artifact))

    with pytest.raises(SystemExit) as excinfo:
        runpy.run_path(str(script), run_name="__main__")

    assert excinfo.value.code == 7
    assert len(calls) == 6
    records = read_payload(artifact)["records"]
    assert len(records) == 1
    row = records[0]
    assert {key: row[key] for key in ("runner", "kind", "suite", "subject", "status", "exit_code")} == {
        "runner": "analyst-verify",
        "kind": "test_file",
        "suite": "analyst-verify",
        "subject": "runtime.test.mjs",
        "status": "failed",
        "exit_code": 7,
    }
    assert isinstance(row["duration_ms"], int) and row["duration_ms"] >= 0


def workflow_step(job, name):
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "build-backend.yml").read_text(encoding="utf-8"))
    steps = workflow["jobs"][job]["steps"]
    matches = [step for step in steps if step.get("name") == name]
    assert len(matches) == 1
    return steps, matches[0]


def assert_upload(job, test_step_name, upload_step_name, artifact_path):
    steps, test_step = workflow_step(job, test_step_name)
    upload_matches = [step for step in steps if step.get("name") == upload_step_name]
    assert len(upload_matches) == 1
    upload = upload_matches[0]
    assert steps.index(test_step) < steps.index(upload)
    assert upload["if"] == "always()"
    assert upload["uses"] == "actions/upload-artifact@v4"
    assert upload["with"]["path"] == artifact_path
    assert upload["with"]["if-no-files-found"] == "ignore"
    assert upload["with"]["include-hidden-files"] is True
    return test_step, upload


def test_workflow_backend_test_uploads_duration_artifact_even_on_failure():
    test_step, upload = assert_upload(
        "test",
        "Run backend test suite",
        "Upload backend test duration telemetry",
        ".telemetry/backend-test-shard-${{ matrix.shard }}.json",
    )
    assert "set +e\nDIME_PYTEST_DURATION_DIR=.telemetry/backend-test-fragments-shard-${{ matrix.shard }} python -m pytest $files -q -m \"not canonical_warehouse\" -n 4 --dist loadfile --no-loadscope-reorder\ncode=$?" in test_step["run"]
    assert "--merge-duration-fragments .telemetry/backend-test-fragments-shard-${{ matrix.shard }}" in test_step["run"]
    assert "--suite backend-python --subject shard-${{ matrix.shard }}" in test_step["run"]
    assert "exit \"$code\"" in test_step["run"]
    assert upload["with"]["name"] == "backend-test-duration-telemetry-${{ matrix.shard }}-${{ github.sha }}"
    assert upload["with"]["retention-days"] == 14


def test_workflow_frontend_test_uploads_duration_artifact_even_on_failure():
    test_step, upload = assert_upload(
        "frontend",
        "Run the frontend test suite",
        "Upload frontend test duration telemetry",
        ".telemetry/frontend-test-shard-${{ matrix.shard }}.json",
    )
    assert "set +e\nnpx tsx --test $files\ncode=$?" in test_step["run"]
    assert "--suite frontend-unit --subject shard-${{ matrix.shard }}" in test_step["run"]
    assert upload["with"]["name"] == "frontend-test-duration-telemetry-${{ matrix.shard }}-${{ github.sha }}"


def test_workflow_analyst_uploads_verify_and_suite_duration_artifact_even_on_failure():
    test_step, upload = assert_upload(
        "analyst",
        "Run the analyst suites",
        "Upload analyst duration telemetry",
        ".telemetry/analyst-verify.json",
    )
    assert test_step["env"] == {"DIME_DURATION_TELEMETRY": "${{ github.workspace }}/.telemetry/analyst-verify.json"}
    assert "--suite analyst --subject npm-test" in test_step["run"]
    assert upload["with"]["name"] == "analyst-duration-telemetry-${{ github.sha }}"


def test_workflow_browser_evidence_uploads_include_duration_file_roots_even_on_failure():
    expectations = [
        ("browser-replay", "Upload replay browser evidence", "frontend/e2e/artifacts/replay"),
        ("browser-integration", "Upload integration browser evidence", "frontend/e2e/artifacts/integration"),
        ("browser-regression", "Upload regression browser evidence", "frontend/e2e/artifacts/regression"),
    ]
    for job, step_name, artifact_path in expectations:
        steps = yaml.safe_load((ROOT / ".github" / "workflows" / "build-backend.yml").read_text(encoding="utf-8"))["jobs"][job]["steps"]
        matches = [step for step in steps if step.get("name") == step_name]
        assert len(matches) == 1
        assert matches[0]["if"] == "always()"
        assert matches[0]["uses"] == "actions/upload-artifact@v4"
        assert matches[0]["with"]["path"] == artifact_path
        assert matches[0]["with"]["if-no-files-found"] == "ignore"
