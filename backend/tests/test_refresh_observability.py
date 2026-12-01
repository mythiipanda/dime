import sys
import time
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from net_retry import is_transient, retry_call
from warehouse_meta import collect_inventory, write_meta


def test_transient_classifier():
    for text in ("503 Service Unavailable", "HTTP Error 429 Too Many Requests",
                 "Connection reset by peer", "502 Bad Gateway",
                 "error: RPC failed; HTTP 403 curl 22 proxy tunnel"):
        assert is_transient(text), text
    for text in ("404 not found", "syntax error in query", "constraint violation"):
        assert not is_transient(text), text


def test_retry_call_succeeds_first_try():
    calls = []
    out = retry_call(lambda: calls.append(1) or "ok", what="test")
    assert out == "ok" and len(calls) == 1


def test_retry_call_retries_transient_then_succeeds(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    state = {"n": 0}

    def flaky():
        state["n"] += 1
        if state["n"] < 3:
            raise ConnectionError("503 service unavailable")
        return "recovered"

    assert retry_call(flaky, what="test") == "recovered"
    assert state["n"] == 3


def test_retry_call_no_retry_on_permanent(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    state = {"n": 0}

    def broken():
        state["n"] += 1
        raise ValueError("constraint violation: bad data")

    with pytest.raises(ValueError):
        retry_call(broken, what="test")
    assert state["n"] == 1


def test_retry_call_exhausts_attempts(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    state = {"n": 0}

    def always_down():
        state["n"] += 1
        raise ConnectionError("503 service unavailable")

    with pytest.raises(ConnectionError):
        retry_call(always_down, what="test", attempts=3)
    assert state["n"] == 3


@pytest.fixture()
def meta_db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_x(_season VARCHAR, _source VARCHAR, _fetched_at VARCHAR, v INTEGER)")
    con.execute("INSERT INTO silver_x VALUES ('2025-26','espn','2026-11-01T00:00:00Z',1),"
                "('2026-27','espn','2026-11-30T00:00:00Z',2)")
    con.execute("CREATE TABLE plain_table(v INTEGER)")
    con.execute("INSERT INTO plain_table VALUES (1)")
    con.close()
    return path


def test_collect_inventory(meta_db):
    rows = {r["table_name"]: r for r in collect_inventory(str(meta_db))}
    x = rows["silver_x"]
    assert x["row_count"] == 2
    assert x["season_min"] == "2025-26" and x["season_max"] == "2026-27"
    assert x["max_fetched_at"].startswith("2026-11-30")
    assert x["sources"] == "espn"
    assert rows["plain_table"]["season_min"] is None


def test_write_meta_roundtrip(meta_db):
    n = write_meta(str(meta_db))
    assert n == 2
    con = duckdb.connect(str(meta_db), read_only=True)
    rows = con.execute("SELECT table_name, row_count, meta_refreshed_at FROM warehouse_meta ORDER BY 1").fetchall()
    con.close()
    assert len(rows) == 2
    assert all(r[2] for r in rows)
    n2 = write_meta(str(meta_db))
    con = duckdb.connect(str(meta_db), read_only=True)
    total = con.execute("SELECT COUNT(*) FROM warehouse_meta").fetchone()[0]
    con.close()
    assert n2 == 2 and total == 2


def test_meta_excludes_itself(meta_db):
    write_meta(str(meta_db))
    names = {r["table_name"] for r in collect_inventory(str(meta_db))}
    assert "warehouse_meta" not in names


def test_manifest_carries_freshness(meta_db):
    from publish_warehouse import build_manifest
    manifest = build_manifest("d/r", "main", meta_db, "abc", 100)
    assert "freshness" in manifest
    assert manifest["freshness"]["silver_x"]["rows"] == 2
    assert manifest["freshness"]["silver_x"]["max_fetched_at"].startswith("2026-11-30")
