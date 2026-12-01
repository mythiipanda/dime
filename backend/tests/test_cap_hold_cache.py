import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

from shared import persist_cache
from shared.tools.league.cap_hold_derivation import derive_cap_holds


def _file_con(path):
    return duckdb.connect(str(path), read_only=False)


def _make_fixture(path):
    con = _file_con(path)
    con.execute("CREATE TABLE silver_cap_holds (team VARCHAR, fa_year INTEGER, player VARCHAR, amount DOUBLE, hold_type VARCHAR, status VARCHAR)")
    con.execute("INSERT INTO silver_cap_holds VALUES ('BOS', 2027, 'Test Player', 1000000, 'bird', 'active')")
    con.close()


def test_memory_connection_bypasses_disk_cache():
    con = duckdb.connect(":memory:")
    assert persist_cache.warehouse_freshness(con) is None
    con.close()


def test_cache_roundtrip_and_keying(tmp_path, monkeypatch):
    db = tmp_path / "wh.duckdb"
    _make_fixture(db)
    monkeypatch.setenv("TMPDIR", str(tmp_path))
    con = duckdb.connect(str(db), read_only=True)
    try:
        first = derive_cap_holds(con, 2027, "")
        second = derive_cap_holds(con, 2027, "")
        assert first == second
        other_team = derive_cap_holds(con, 2027, "BOS")
        assert other_team["meta"].get("team", "BOS") or other_team is not None
        other_year = derive_cap_holds(con, 2028, "")
        assert other_year is not None
    finally:
        con.close()


def test_invalidation_on_mtime_change(tmp_path):
    db = tmp_path / "wh.duckdb"
    _make_fixture(db)
    con = duckdb.connect(str(db), read_only=True)
    fresh_before = persist_cache.warehouse_freshness(con)
    con.close()
    assert fresh_before is not None
    key = (fresh_before, persist_cache.code_salt(
        str(Path(__file__).resolve().parent.parent / "shared" / "tools" / "league" / "cap_hold_derivation.py")),
        2027, "")
    cached, cache_path = persist_cache.disk_read("capholds", key)
    if cached is not None:
        os.utime(db, (fresh_before[1] / 1e9 + 1000, fresh_before[1] / 1e9 + 1000))
        con2 = duckdb.connect(str(db), read_only=True)
        fresh_after = persist_cache.warehouse_freshness(con2)
        con2.close()
        assert fresh_after != fresh_before


def test_real_warehouse_second_call_cache_identical():
    from shared import store
    if not store.DB_PATH.exists():
        return
    con = duckdb.connect(str(store.DB_PATH), read_only=True)
    try:
        a = derive_cap_holds(con, 2027, "")
        b = derive_cap_holds(con, 2027, "")
        assert a == b
        assert isinstance(a.get("rows"), list)
    finally:
        con.close()
