import asyncio

import duckdb
import pytest

from analyst.direct_data import product_rerun
from shared import store

TABLE = "src_" + "a" * 32
PINNED = TABLE + "_v1"
SNAPSHOT = {"columns": ["team", "grade", 'Scout "note"'],
            "rows": [{"team": "BOS", "grade": 7, 'Scout "note"': "Good"},
                     {"team": "NYK", "grade": 8, 'Scout "note"': "Wait"}]}


def query(sql, **kwargs):
    args = {"sql": sql, "source_tables": {TABLE: SNAPSHOT}, **kwargs}
    return asyncio.run(product_rerun.ainvoke(args))


def test_source_inspection_resolves_physical_tables_only():
    sql = f"""WITH grades AS (SELECT * FROM "{TABLE.upper()}") SELECT *
              FROM grades JOIN {PINNED} old USING (team)
              WHERE team <> 'src_{'b' * 32}' /* src_{'c' * 32} */"""
    plan = asyncio.run(product_rerun.ainvoke({"sql": sql, "inspect_sources": True}))
    assert plan["ok"]
    assert sorted(plan["source_tables"]) == [TABLE, PINNED]


def test_imports_only_paging_preserves_quoted_names_and_does_not_open_warehouse(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "absent.duckdb")
    result = query(f'SELECT team, "Scout ""note""" AS note FROM {TABLE} ORDER BY grade DESC',
                   offset=1, limit=1)
    assert result["ok"], result
    assert result["rows"] == [{"team": "BOS", "note": "Good"}]
    assert result["tables"] == [TABLE]
    assert result["total_rows"] == 2
    assert result["offset"] == 1
    assert not store.DB_PATH.exists()


def test_pinned_and_current_tables_join_allowlisted_warehouse_without_persistence(tmp_path, monkeypatch):
    path = tmp_path / "fictional team's warehouse.duckdb"
    with duckdb.connect(str(path)) as db:
        db.execute("CREATE TABLE silver_standings AS SELECT 'BOS' AS team, 55 AS wins")
        db.execute("CREATE TABLE private_table AS SELECT 1 AS value")
    monkeypatch.setattr(store, "DB_PATH", path)
    old = {"columns": ["team", "grade"], "rows": [{"team": "BOS", "grade": 4}]}
    sql = f"""SELECT team, now.grade - old.grade AS trend, wins
              FROM {TABLE} now JOIN {PINNED} old USING (team)
              JOIN silver_standings USING (team)"""
    result = query(sql, source_tables={TABLE: SNAPSHOT, PINNED: old})
    assert result["ok"], result
    assert result["rows"] == [{"team": "BOS", "trend": 3, "wins": 55}]
    assert not query(sql)["ok"], "a previous connection's pinned table must not remain visible"
    assert not query(f"SELECT * FROM {TABLE}, private_table")["ok"]
    with duckdb.connect(str(path), read_only=True) as db:
        assert {row[0] for row in db.execute("SHOW TABLES").fetchall()} == {"silver_standings", "private_table"}


@pytest.mark.parametrize("sql", [
    f"DELETE FROM {TABLE}",
    f"WITH t AS (SELECT * FROM {TABLE}) UPDATE {TABLE} SET grade = 4",
    f"SELECT * FROM {TABLE}; SELECT 1",
    f"SELECT * FROM {TABLE}, read_csv('file.csv')",
    f"SELECT * FROM {TABLE}, information_schema.tables",
    f"SELECT * FROM {TABLE}, pragma_table_info('silver_standings')",
])
def test_imports_retain_readonly_and_table_guards(sql):
    result = query(sql)
    assert not result["ok"]
    assert result["error_kind"] in ("validation", "read_only")
    assert not result.get("rows")


def test_limits_and_external_access():
    settings = query(f"""SELECT current_setting('enable_external_access') AS external_access,
                          current_setting('lock_configuration') AS locked
                          FROM {TABLE} LIMIT 1""")
    assert settings["ok"], settings
    assert settings["rows"] == [{"external_access": False, "locked": True}]
    for args in ({"offset": 0, "limit": 201}, {"offset": 1_000_001, "limit": 5},
                 {"source_tables": {TABLE: {**SNAPSHOT, "rows": SNAPSHOT["rows"] * 501}}},
                 {"source_tables": {TABLE: {**SNAPSHOT, "columns": ["team", "TEAM"]}}}):
        rejected = query(f"SELECT * FROM {TABLE}", **args)
        assert not rejected["ok"]
        assert rejected["error_kind"] == "validation"
    too_large = query(f"SELECT repeat('x', 90000) AS details FROM {TABLE} LIMIT 1")
    assert not too_large["ok"]
    assert not too_large.get("rows")


def test_input_size_table_count_and_shared_query_deadline(monkeypatch):
    from shared.tools.league import sql_schema

    large = {"columns": ["note"], "rows": [{"note": "x" * 16000}] * 132}
    rejected = query(f"SELECT * FROM {TABLE}", source_tables={TABLE: large})
    assert not rejected["ok"]
    assert "smaller" in rejected["error"]
    five = ", ".join(TABLE + f"_v{i}" for i in range(1, 6))
    rejected = asyncio.run(product_rerun.ainvoke({
        "sql": "SELECT * FROM " + five, "inspect_sources": True,
    }))
    assert not rejected["ok"]
    assert "four" in rejected["error"]

    monkeypatch.setattr(sql_schema, "RERUN_TIMEOUT_S", 0)
    timed_out = query(f"SELECT * FROM {TABLE}")
    assert not timed_out["ok"]
    assert timed_out["error_type"] == "TimeoutError"
