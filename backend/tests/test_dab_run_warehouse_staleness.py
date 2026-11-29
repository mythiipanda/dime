import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "scripts"))

import dab_run


def _write(path, content, mtime):
    path.write_bytes(content)
    import os
    os.utime(path, (mtime, mtime))


def test_divergence_detects_stale_snapshot(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _write(runtime, b"old-snapshot", 1000)
    _write(canonical, b"refreshed-canonical", 2000)
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    d = dab_run.warehouse_divergence()
    assert d["matches_canonical"] is False
    assert d["stale_snapshot"] is True


def test_divergence_matching_hardlink_or_copy_passes(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _write(runtime, b"same-bytes", 1000)
    _write(canonical, b"same-bytes", 2000)
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    d = dab_run.warehouse_divergence()
    assert d["matches_canonical"] is True
    assert d["stale_snapshot"] is False


def test_divergence_newer_runtime_flags_but_not_stale(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _write(runtime, b"intentional-variant", 3000)
    _write(canonical, b"canonical", 2000)
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    d = dab_run.warehouse_divergence()
    assert d["matches_canonical"] is False
    assert d["stale_snapshot"] is False


def test_divergence_no_canonical_is_inconclusive(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    _write(runtime, b"x", 1000)
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", tmp_path / "warehouse.duckdb")
    d = dab_run.warehouse_divergence()
    assert d == {"canonical_present": False}


def test_metadata_carries_divergence_fields(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _write(runtime, b"old", 1000)
    _write(canonical, b"new", 2000)
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    meta = dab_run.warehouse_metadata()
    assert meta["warehouse_stale_snapshot"] is True
    assert meta["warehouse_matches_canonical"] is False
    assert meta["warehouse_canonical_present"] is True
    assert "warehouse_sha256" in meta
