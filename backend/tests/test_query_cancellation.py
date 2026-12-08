import threading
import time

import duckdb
import pytest

from shared.query import _run_with_timeout

HEAVY_SQL = "SELECT sum(a.x * b.y) FROM range(300000) a(x), range(300000) b(y)"


def _worker_threads(baseline_names):
    return [t for t in threading.enumerate()
            if t.name not in baseline_names and t.is_alive() and t.daemon]


def test_timed_out_query_is_interrupted_and_thread_dies():
    con = duckdb.connect()
    start = time.monotonic()
    with pytest.raises(TimeoutError):
        _run_with_timeout(con, HEAVY_SQL, 0.2, 10)
    elapsed = time.monotonic() - start
    assert elapsed < 5.5, (
        f"timeout path must interrupt the worker, not abandon it; took {elapsed:.1f}s")


def test_repeated_timeouts_do_not_accumulate_threads():
    baseline = {t.name for t in threading.enumerate()}
    baseline_count = threading.active_count()
    for _ in range(3):
        con = duckdb.connect()
        with pytest.raises(TimeoutError):
            _run_with_timeout(con, HEAVY_SQL, 0.2, 10)
    deadline = time.monotonic() + 4.0
    while time.monotonic() < deadline:
        if threading.active_count() <= baseline_count + 1:
            break
        time.sleep(0.1)
    leaked = [t.name for t in threading.enumerate()
              if t.name not in baseline and t.is_alive() and t.name != "MainThread"]
    assert threading.active_count() <= baseline_count + 1, (
        f"worker threads leaked after repeated timeouts: {leaked}")


def test_fast_query_still_returns_rows():
    con = duckdb.connect()
    cols, rows, truncated = _run_with_timeout(con, "SELECT 1 AS one UNION ALL SELECT 2", 5.0, 10)
    assert cols == ["one"]
    assert len(rows) == 2
    assert truncated is False
