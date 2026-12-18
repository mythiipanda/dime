import os
import time


import pytest


import refresh_prune as rp


@pytest.fixture(autouse=True)
def _ample_disk(monkeypatch):
    import shutil as sh
    real = sh.disk_usage
    monkeypatch.setattr(sh, "disk_usage",
                        lambda p: real(p).__class__(0, 0, 10 * 1024 ** 4))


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
    import tempfile
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    stale = _mkdir_aged(tmp_path, "dime-refresh-old", 72 * 3600)
    fresh = _mkdir_aged(tmp_path, "dime-refresh-new", 3600)
    other = _mkdir_aged(tmp_path, "unrelated-dir", 72 * 3600)
    pruned = rp.prune_stale_refresh_dirs()
    assert stale in pruned
    assert not stale.exists()
    assert fresh.exists()
    assert other.exists()


def test_prune_respects_exclude(tmp_path, monkeypatch):
    import tempfile
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    stale = _mkdir_aged(tmp_path, "dime-refresh-active", 72 * 3600)
    pruned = rp.prune_stale_refresh_dirs(exclude=stale)
    assert stale not in pruned
    assert stale.exists()


def test_prune_empty_tempdir_is_noop(tmp_path, monkeypatch):
    import tempfile
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    assert rp.prune_stale_refresh_dirs() == []
