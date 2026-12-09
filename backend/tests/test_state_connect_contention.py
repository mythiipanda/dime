import subprocess
import sys
import time

import duckdb
import pytest

from shared import store
import shared.store.connections as connections_mod


def _spawn_holder(path: str, hold_s: float) -> subprocess.Popen:
    script = (
        "import duckdb, time, sys\n"
        "con = duckdb.connect(sys.argv[1])\n"
        "con.execute('CREATE TABLE IF NOT EXISTS t (x INTEGER)')\n"
        "print('holding', flush=True)\n"
        f"time.sleep({hold_s})\n"
        "con.close()\n"
    )
    proc = subprocess.Popen(
        [sys.executable, "-c", script, str(path)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdout is not None
    line = proc.stdout.readline()
    assert "holding" in line
    return proc


def test_state_connect_tolerates_transient_cross_process_lock(monkeypatch, tmp_path):
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    holder = _spawn_holder(str(path), 1.5)
    try:
        start = time.monotonic()
        con = store.state_connect()
        try:
            con.execute("SELECT 1").fetchone()
        finally:
            con.close()
        elapsed = time.monotonic() - start
        assert elapsed < 8.0
    finally:
        holder.wait(timeout=10)


def test_state_connect_raises_after_budget_when_lock_never_clears(monkeypatch, tmp_path):
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    monkeypatch.setattr(connections_mod, "_STATE_CONNECT_BUDGET_S", 0.4)
    holder = _spawn_holder(str(path), 5.0)
    try:
        start = time.monotonic()
        with pytest.raises(duckdb.IOException):
            store.state_connect()
        assert time.monotonic() - start < 3.0
    finally:
        holder.wait(timeout=10)


def test_state_connect_survives_inprocess_attach_race(monkeypatch, tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    monkeypatch.setattr(store, "STATE_PATH", tmp_path / "state.duckdb")
    monkeypatch.setattr(store, "STATE_LOCK_PATH", tmp_path / ".state.lock")

    def _roundtrip(_i):
        con = store.state_connect()
        try:
            con.execute("SELECT 1").fetchone()
        finally:
            con.close()
        return True

    for _round in range(20):
        with ThreadPoolExecutor(max_workers=8) as pool:
            assert all(pool.map(_roundtrip, range(8)))
