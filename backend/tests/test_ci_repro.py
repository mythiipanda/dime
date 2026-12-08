import hashlib
import subprocess
import sys
from pathlib import Path


import ci_repro

ROOT = Path(__file__).resolve().parents[2]


def test_shard_files_match_ci_cksum_semantics():
    for shard in range(ci_repro.SHARD_WIDTH):
        files = ci_repro.shard_files(shard)
        assert files, f"shard {shard} empty"
        for rel in files:
            digest = subprocess.run(
                ["cksum"], input=rel.encode(), capture_output=True).stdout.split()[0]
            assert int(digest) % ci_repro.SHARD_WIDTH == shard
    union = sorted(
        f for shard in range(ci_repro.SHARD_WIDTH) for f in ci_repro.shard_files(shard))
    assert union == sorted(
        str(p.relative_to(ROOT))
        for p in (ROOT / "backend" / "tests").glob("test_*.py"))


def test_shard_partition_is_total_and_disjoint():
    shards = [set(ci_repro.shard_files(s)) for s in range(ci_repro.SHARD_WIDTH)]
    for i, a in enumerate(shards):
        for b in shards[i + 1:]:
            assert not (a & b), "shards must be disjoint"
    assert any("backend/tests/test_ci_repro.py" in s for s in shards)


def test_shard_width_matches_workflow_matrix():
    import re
    workflow = (ROOT / ".github" / "workflows" / "build-backend.yml").read_text(encoding="utf-8")
    match = re.search(r"shard:\s*\[([^\]]+)\]", workflow)
    assert match, "workflow must declare a shard matrix"
    workflow_shards = sorted(int(x) for x in match.group(1).split(",") if x.strip().isdigit())
    assert workflow_shards == list(range(ci_repro.SHARD_WIDTH)), (
        f"workflow shards {workflow_shards} do not cover ci_repro width {ci_repro.SHARD_WIDTH}")
    modulo = re.search(r"\$\(\(h % (\d+)\)\)", workflow)
    assert modulo, "workflow shard math must modulo the cksum hash"
    assert int(modulo.group(1)) == ci_repro.SHARD_WIDTH, (
        "local reproduction width must equal the CI modulo or shard file sets diverge")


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
