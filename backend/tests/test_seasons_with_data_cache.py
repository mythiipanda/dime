import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

import duckdb

from shared import store
from shared.store import schema
from shared.store.schema import seasons_with_data


def _point(monkeypatch, db):
    monkeypatch.setattr(store, "DB_PATH", str(db))
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _write_warehouse(path, seasons):
    store.warehouse_pool_clear()
    if os.path.exists(path):
        os.remove(path)
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_gamelogs (GAME_ID VARCHAR, _season VARCHAR)")
    con.executemany(
        "INSERT INTO silver_hist_gamelogs VALUES ('0022300001', ?)",
        [(s,) for s in seasons],
    )
    con.close()


def test_cache_invalidates_when_warehouse_file_is_rewritten(tmp_path, monkeypatch):
    db = tmp_path / "fixture.duckdb"
    _point(monkeypatch, db)
    _write_warehouse(db, ["2022-23"])
    schema._seasons_cache.clear()
    assert seasons_with_data() == ["2022-23"]
    assert seasons_with_data() == ["2022-23"]
    store.warehouse_pool_clear()
    import time
    time.sleep(0.01)
    _write_warehouse(db, ["2022-23", "2023-24"])
    _point(monkeypatch, db)
    assert seasons_with_data() == ["2022-23", "2023-24"]


def test_distinct_warehouse_paths_do_not_share_cache(tmp_path, monkeypatch):
    db1 = tmp_path / "a.duckdb"
    db2 = tmp_path / "b.duckdb"
    _write_warehouse(db1, ["2021-22"])
    _write_warehouse(db2, ["2023-24"])
    schema._seasons_cache.clear()
    _point(monkeypatch, db1)
    assert seasons_with_data() == ["2021-22"]
    _point(monkeypatch, db2)
    assert seasons_with_data() == ["2023-24"]
    _point(monkeypatch, db1)
    assert seasons_with_data() == ["2021-22"]
