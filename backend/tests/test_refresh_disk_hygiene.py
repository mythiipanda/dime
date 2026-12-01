import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _mkdir_aged(root, name, age_s):
    d = root / name
    d.mkdir()
    (d / "warehouse.duckdb").write_bytes(b"x" * 100)
    old = time.time() - age_s
    os.utime(d, (old, old))
    return d


def test_prune_removes_only_stale_dirs(tmp_path, monkeypatch):
    import tempfile
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    import refresh_warehouse
    monkeypatch.setattr(refresh_warehouse.tempfile, "gettempdir", lambda: str(tmp_path))
    stale = _mkdir_aged(tmp_path, "dime-refresh-old", 72 * 3600)
    fresh = _mkdir_aged(tmp_path, "dime-refresh-new", 3600)
    other = _mkdir_aged(tmp_path, "unrelated-dir", 72 * 3600)
    pruned = rw.prune_stale_refresh_dirs()
    assert stale in pruned
    assert not stale.exists()
    assert fresh.exists()
    assert other.exists()


def test_prune_respects_exclude(tmp_path, monkeypatch):
    import refresh_warehouse
    monkeypatch.setattr(refresh_warehouse.tempfile, "gettempdir", lambda: str(tmp_path))
    stale = _mkdir_aged(tmp_path, "dime-refresh-active", 72 * 3600)
    pruned = rw.prune_stale_refresh_dirs(exclude=stale)
    assert stale not in pruned
    assert stale.exists()


def test_prune_empty_tempdir_is_noop(tmp_path, monkeypatch):
    import refresh_warehouse
    monkeypatch.setattr(refresh_warehouse.tempfile, "gettempdir", lambda: str(tmp_path))
    assert rw.prune_stale_refresh_dirs() == []
