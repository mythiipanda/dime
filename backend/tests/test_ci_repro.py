import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

import ci_repro

ROOT = Path(__file__).resolve().parents[2]


def test_shard_assignment_is_total_disjoint_and_nonempty():
    durations = ci_repro.load_duration_manifest()
    shards = [ci_repro.shard_files(shard, durations=durations) for shard in range(ci_repro.SHARD_WIDTH)]
    assert all(shard for shard in shards)
    flattened = [name for shard in shards for name in shard]
    assert len(flattened) == len(set(flattened))
    assert sorted(flattened) == ci_repro.test_file_paths()
    assert sum(1 for shard in shards if "backend/tests/test_ci_repro.py" in shard) == 1


def test_duration_assignment_uses_measured_costs_with_exact_fixture():
    files = [
        "backend/tests/test_a.py",
        "backend/tests/test_b.py",
        "backend/tests/test_c.py",
        "backend/tests/test_d.py",
        "backend/tests/test_e.py",
        "backend/tests/test_f.py",
    ]
    durations = {
        "backend/tests/test_a.py": 100,
        "backend/tests/test_b.py": 90,
        "backend/tests/test_c.py": 80,
        "backend/tests/test_d.py": 70,
        "backend/tests/test_e.py": 60,
        "backend/tests/test_f.py": 50,
    }
    buckets = ci_repro.assign_duration_shards(files, durations, 3)
    assert buckets == [
        ["backend/tests/test_a.py", "backend/tests/test_f.py"],
        ["backend/tests/test_b.py", "backend/tests/test_e.py"],
        ["backend/tests/test_c.py", "backend/tests/test_d.py"],
    ]
    assert ci_repro.shard_totals(buckets, durations) == [150, 150, 150]


def test_duration_assignment_improves_greedy_local_optimum_with_swap():
    files = [f"backend/tests/test_{letter}.py" for letter in "abcde"]
    durations = dict(zip(files, [8, 7, 6, 5, 4]))
    buckets = ci_repro.assign_duration_shards(files, durations, 2)
    assert buckets == [
        [
            "backend/tests/test_d.py",
            "backend/tests/test_e.py",
            "backend/tests/test_c.py",
        ],
        ["backend/tests/test_b.py", "backend/tests/test_a.py"],
    ]
    assert ci_repro.shard_totals(buckets, durations) == [15, 15]


def test_shard_files_order_longest_measured_tests_first(monkeypatch):
    files = [f"backend/tests/test_{letter}.py" for letter in "abcde"]
    durations = dict(zip(files, [8, 7, 6, 5, 4]))
    monkeypatch.setattr(ci_repro, "test_file_paths", lambda root=ci_repro.ROOT: files)
    assert ci_repro.shard_files(0, width=2, durations=durations) == [
        "backend/tests/test_c.py",
        "backend/tests/test_d.py",
        "backend/tests/test_e.py",
    ]


def test_real_shard_p95_is_within_fifteen_percent_of_mean():
    durations = ci_repro.load_duration_manifest()
    files = ci_repro.test_file_paths()
    buckets = ci_repro.assign_duration_shards(files, durations)
    totals = ci_repro.shard_totals(buckets, durations)
    assert len(totals) == ci_repro.SHARD_WIDTH
    assert all(total > 0 for total in totals)
    assert ci_repro.shard_balance_ratio(totals) <= 1 + ci_repro.BALANCE_TOLERANCE


def test_unmeasured_tests_use_deterministic_median_fallback():
    durations = {
        "backend/tests/test_measured_a.py": 10,
        "backend/tests/test_measured_b.py": 30,
        "backend/tests/test_measured_c.py": 20,
    }
    files = ["backend/tests/test_measured_a.py", "backend/tests/test_new.py"]
    assert ci_repro.duration_costs(files, durations) == {
        "backend/tests/test_measured_a.py": 10,
        "backend/tests/test_new.py": 20,
    }


def test_shard_width_matches_workflow_matrix_and_uses_duration_assignment():
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "build-backend.yml").read_text(encoding="utf-8"))
    matrix = workflow["jobs"]["test"]["strategy"]["matrix"]
    assert matrix["shard"] == list(range(ci_repro.SHARD_WIDTH))
    steps = workflow["jobs"]["test"]["steps"]
    matches = [step for step in steps if step.get("name") == "Run backend test suite"]
    assert len(matches) == 1
    command = matches[0]["run"]
    assert "python backend/scripts/ci_repro.py --list-shard ${{ matrix.shard }}" in command
    assert "cksum" not in command
    assert "--dist loadfile --no-loadscope-reorder" in command
    assert "DIME_PYTEST_DURATION_DIR=.telemetry/backend-test-fragments-shard-${{ matrix.shard }}" in command
    assert "--merge-duration-fragments .telemetry/backend-test-fragments-shard-${{ matrix.shard }}" in command


def test_write_duration_manifest_consumes_nearest_rank_p95_and_zeroes_deselected(tmp_path, monkeypatch):
    measured = "backend/tests/test_measured.py"
    deselected = "backend/tests/test_deselected.py"
    monkeypatch.setattr(ci_repro, "test_file_paths", lambda root=ci_repro.ROOT: [measured, deselected])
    artifact = tmp_path / "artifact.json"
    rows = []
    for duration in [10, 20, 30, 40]:
        rows.append({
            "runner": "fixture",
            "kind": "test_file",
            "suite": "backend-python",
            "subject": measured,
            "status": "passed",
            "exit_code": 0,
            "started_at": "2026-01-01T00:00:00.000Z",
            "duration_ms": duration,
        })
    rows.append({
        "runner": "fixture",
        "kind": "suite",
        "suite": "backend-python",
        "subject": "shard-0",
        "status": "passed",
        "exit_code": 0,
        "started_at": "2026-01-01T00:00:00.000Z",
        "duration_ms": 999,
    })
    artifact.write_text(json.dumps({"schema_version": 1, "records": rows}), encoding="utf-8")
    output = tmp_path / "manifest.json"
    durations = ci_repro.write_duration_manifest([artifact], output)
    assert durations == {measured: 40, deselected: 0}
    payload = json.loads(output.read_text(encoding="utf-8"))
    assert payload["schema_version"] == 1
    assert payload["suite"] == "backend-python"
    assert payload["measurement"] == "pytest-xdist-loadfile-wall-clock"
    assert payload["aggregation"] == "nearest-rank-p95"
    assert payload["files"] == durations


def _fragment(path, rows):
    path.write_text(json.dumps({"schema_version": 1, "records": rows}), encoding="utf-8")


def test_write_test_file_duration_artifact_merges_worker_fragments_exactly(tmp_path):
    fragments = tmp_path / "fragments"
    fragments.mkdir()
    _fragment(fragments / "worker-b.json", [{
        "file": "backend/tests/test_b.py",
        "started_ms": 2500,
        "duration_ms": 700,
        "failed": True,
    }])
    _fragment(fragments / "worker-a.json", [{
        "file": "backend/tests/test_a.py",
        "started_ms": 1000,
        "duration_ms": 500,
        "failed": False,
    }])
    output = tmp_path / "artifact.json"
    assert ci_repro.write_test_file_duration_artifact(fragments, output, "test-runner") == 2
    payload = json.loads(output.read_text(encoding="utf-8"))
    assert payload["schema_version"] == 1
    assert payload["records"] == [
        {
            "runner": "test-runner",
            "kind": "test_file",
            "suite": "backend-python",
            "subject": "backend/tests/test_a.py",
            "status": "passed",
            "exit_code": 0,
            "started_at": "1970-01-01T00:00:01.000Z",
            "duration_ms": 500,
        },
        {
            "runner": "test-runner",
            "kind": "test_file",
            "suite": "backend-python",
            "subject": "backend/tests/test_b.py",
            "status": "failed",
            "exit_code": 1,
            "started_at": "1970-01-01T00:00:02.500Z",
            "duration_ms": 700,
        },
    ]


def test_write_test_file_duration_artifact_rejects_duplicate_file_fragments(tmp_path):
    fragments = tmp_path / "fragments"
    fragments.mkdir()
    row = {"file": "backend/tests/test_a.py", "started_ms": 1000, "duration_ms": 10, "failed": False}
    _fragment(fragments / "worker-a.json", [row])
    _fragment(fragments / "worker-b.json", [row])
    with pytest.raises(ValueError, match="duplicate pytest duration fragment"):
        ci_repro.write_test_file_duration_artifact(fragments, tmp_path / "artifact.json", "test-runner")


def test_xdist_loadfile_writes_exactly_one_worker_fragment(tmp_path):
    env = os.environ.copy()
    for name in ("PYTEST_XDIST_WORKER", "PYTEST_XDIST_TESTRUNUID", "PYTEST_XDIST_WORKER_COUNT"):
        env.pop(name, None)
    env["DIME_PYTEST_DURATION_DIR"] = str(tmp_path)
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "backend/tests/test_ci_repro.py::test_help_runs",
            "-q",
            "-n",
            "2",
            "--dist",
            "loadfile",
        ],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    fragments = sorted(tmp_path.glob("*.json"))
    assert len(fragments) == 1
    assert "-gw" in fragments[0].name
    payload = json.loads(fragments[0].read_text(encoding="utf-8"))
    assert payload["schema_version"] == 1
    assert len(payload["records"]) == 1
    row = payload["records"][0]
    assert row["file"] == "backend/tests/test_ci_repro.py"
    assert row["failed"] is False
    assert isinstance(row["started_ms"], int) and row["started_ms"] > 0
    assert isinstance(row["duration_ms"], int) and row["duration_ms"] >= 0


def test_duration_manifest_orders_long_files_first_in_pytest(tmp_path):
    cheap = ROOT / "backend" / "tests" / "test_tmp_duration_order_a.py"
    expensive = ROOT / "backend" / "tests" / "test_tmp_duration_order_z.py"
    cheap_rel = "backend/tests/test_tmp_duration_order_a.py"
    expensive_rel = "backend/tests/test_tmp_duration_order_z.py"
    manifest = tmp_path / "durations.json"
    fragments = tmp_path / "fragments"
    manifest.write_text(json.dumps({
        "schema_version": 1,
        "suite": "backend-python",
        "files": {cheap_rel: 1, expensive_rel: 1000},
    }), encoding="utf-8")
    cheap.write_text("def test_cheap_one():\n    assert True\n\ndef test_cheap_two():\n    assert True\n", encoding="utf-8")
    expensive.write_text("import time\n\ndef test_expensive():\n    time.sleep(0.05)\n", encoding="utf-8")
    env = os.environ.copy()
    for name in ("PYTEST_XDIST_WORKER", "PYTEST_XDIST_TESTRUNUID", "PYTEST_XDIST_WORKER_COUNT"):
        env.pop(name, None)
    env["DIME_PYTEST_DURATION_DIR"] = str(fragments)
    env["DIME_TEST_DURATION_MANIFEST"] = str(manifest)
    try:
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "pytest",
                cheap_rel,
                expensive_rel,
                "-q",
                "-n",
                "1",
                "--dist",
                "loadfile",
                "--no-loadscope-reorder",
            ],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
        )
    finally:
        cheap.unlink(missing_ok=True)
        expensive.unlink(missing_ok=True)
    assert result.returncode == 0, result.stdout + result.stderr
    rows = []
    for fragment in fragments.glob("*.json"):
        rows.extend(json.loads(fragment.read_text(encoding="utf-8"))["records"])
    starts = {row["file"]: row["started_ms"] for row in rows}
    assert set(starts) == {cheap_rel, expensive_rel}
    assert starts[expensive_rel] < starts[cheap_rel]


def test_help_runs():
    rc = subprocess.run(
        [sys.executable, str(ROOT / "backend" / "scripts" / "ci_repro.py"), "--help"],
        capture_output=True).returncode
    assert rc == 0


def test_sha256_streaming_matches_one_shot(tmp_path):
    payload = (b"warehouse-bytes" * 100000) + bytes(range(256)) * 1000
    assert len(payload) > (1 << 20) or len(payload) > 0
    target = tmp_path / "blob.bin"
    target.write_bytes(payload)
    assert ci_repro._sha256_streaming(target) == hashlib.sha256(payload).hexdigest()


def test_sha256_streaming_reads_in_chunks(tmp_path, monkeypatch):
    payload = b"x" * ((1 << 20) + 17)
    target = tmp_path / "big.bin"
    target.write_bytes(payload)
    reads = []
    real_open = open

    class Tracker:
        def __init__(self, handle):
            self._handle = handle
        def read(self, n=-1):
            reads.append(n)
            return self._handle.read(n)
        def __enter__(self):
            return self
        def __exit__(self, *exc):
            self._handle.close()
            return False

    def tracking_open(path, mode="r", *args, **kwargs):
        if mode == "rb" and str(path) == str(target):
            return Tracker(real_open(path, mode))
        return real_open(path, mode, *args, **kwargs)

    monkeypatch.setattr("builtins.open", tracking_open)
    assert ci_repro._sha256_streaming(target) == hashlib.sha256(payload).hexdigest()
    assert reads and all(n == (1 << 20) for n in reads), (
        "hashing must stream bounded chunks, never an unbounded whole-file read")


def _run_main(argv):
    real = sys.argv
    try:
        sys.argv = argv
        return ci_repro.main()
    finally:
        sys.argv = real


def test_dry_run_never_downloads_or_overwrites(tmp_path, monkeypatch):
    monkeypatch.setattr(ci_repro, "DATA", tmp_path)
    local = tmp_path / "warehouse.duckdb"
    local.write_bytes(b"local-dev-warehouse-must-survive")
    monkeypatch.setattr(ci_repro, "expected_warehouse_sha", lambda token="": "0" * 64)

    def forbidden_download(url, dest, token):
        raise AssertionError("dry run must not download anything")

    monkeypatch.setattr(ci_repro, "_download", forbidden_download)
    rc = _run_main(["ci_repro.py", "--dry-run", "--shard", "2"])
    assert rc != 0, "mismatched warehouse must report failure in dry run"
    assert local.read_bytes() == b"local-dev-warehouse-must-survive", (
        "dry run must never overwrite the local warehouse")


def test_dry_run_reports_shard_coverage_and_match(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(ci_repro, "DATA", tmp_path)
    (tmp_path / "warehouse.duckdb").write_bytes(b"fixture")
    monkeypatch.setattr(ci_repro, "expected_warehouse_sha", lambda token="": "0" * 64)
    monkeypatch.setattr(ci_repro, "_sha256_streaming", lambda path: "0" * 64)
    rc = _run_main(["ci_repro.py", "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    for shard in range(ci_repro.SHARD_WIDTH):
        assert f"shard {shard}:" in out, f"dry run must report shard {shard} coverage"
        assert "estimated" in out
    assert "matches" in out


def test_dry_run_missing_warehouse_reports_without_fetching(tmp_path, monkeypatch):
    monkeypatch.setattr(ci_repro, "DATA", tmp_path)
    monkeypatch.setattr(ci_repro, "expected_warehouse_sha", lambda token="": "0" * 64)

    def forbidden_download(url, dest, token):
        raise AssertionError("dry run must not download anything")

    monkeypatch.setattr(ci_repro, "_download", forbidden_download)
    assert _run_main(["ci_repro.py", "--dry-run"]) != 0


def test_fetch_warehouse_uses_streaming_hash(tmp_path, monkeypatch):
    monkeypatch.setattr(ci_repro, "DATA", tmp_path)
    payload = b"fixture-warehouse"
    (tmp_path / "warehouse.duckdb").write_bytes(payload)
    import hashlib as _hl
    expected = _hl.sha256(payload).hexdigest()
    monkeypatch.setattr(ci_repro, "expected_warehouse_sha", lambda token="": expected)
    calls = []
    real = ci_repro._sha256_streaming

    def spy(path):
        calls.append(str(path))
        return real(path)

    monkeypatch.setattr(ci_repro, "_sha256_streaming", spy)

    def forbidden_download(url, dest, token):
        raise AssertionError("matching warehouse must not be re-downloaded")

    monkeypatch.setattr(ci_repro, "_download", forbidden_download)
    result = ci_repro.fetch_warehouse()
    assert result == tmp_path / "warehouse.duckdb"
    assert calls, "integrity check must hash through the streaming helper"
