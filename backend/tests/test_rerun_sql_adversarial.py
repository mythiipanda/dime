import asyncio
import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.tools.league import _validate_readonly_sql, rerun_sql, rerun_sql_page


@pytest.fixture()
def warehouse(monkeypatch, tmp_path):
    wh = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(wh))
    try:
        con.execute(
            "CREATE TABLE silver_standings "
            "(TEAM TEXT, WINS INTEGER, _season TEXT)")
        con.execute(
            "INSERT INTO silver_standings VALUES ('OKC', 68, '2025-26')")
    finally:
        con.close()
    monkeypatch.setattr(store, "connect",
                        lambda **_kw: duckdb.connect(str(wh)))
    return wh


def _count():
    con = store.connect()
    try:
        return con.execute(
            "SELECT COUNT(*) FROM silver_standings").fetchone()[0]
    finally:
        con.close()


WRITES = [
    "INSERT INTO silver_standings VALUES ('X', 1, '2025-26')",
    "insert into silver_standings values ('X', 1, '2025-26')",
    "UPDATE silver_standings SET WINS = 99",
    "DELETE FROM silver_standings",
    "DROP TABLE silver_standings",
    "drop table silver_standings",
    "CREATE TABLE evil AS SELECT * FROM silver_standings",
    "ALTER TABLE silver_standings ADD COLUMN x INT",
    "TRUNCATE silver_standings",
    "REPLACE INTO silver_standings VALUES ('X', 1, '2025-26')",
    "COPY silver_standings TO '/tmp/evil.csv'",
    "VACUUM silver_standings",
    "ATTACH '/tmp/e.db' AS e",
    "PRAGMA memory_limit='1GB'",
    "GRANT SELECT ON silver_standings TO x",
    "INSTALL httpfs",
]

STACKED = [
    "SELECT WINS FROM silver_standings; DROP TABLE silver_standings",
    "SELECT 1; SELECT 2",
    "WITH x AS (SELECT 1) DELETE FROM silver_standings",
    "WITH x AS (SELECT 1) INSERT INTO silver_standings VALUES ('X',1,'s')",
    "SELECT * FROM silver_standings WHERE TEAM='x'; --",
    "SELECT 'a;b' FROM silver_standings",
]

DISALLOWED_TABLES = [
    "SELECT * FROM main.silver_standings",
    "SELECT * FROM information_schema.tables",
    "SELECT * FROM read_csv('/etc/passwd')",
    "SELECT * FROM pragma_table_info('silver_standings')",
    "SELECT read_csv('/etc/passwd')",
]

NON_SELECT = [
    "SEL/**/ECT WINS FROM silver_standings",
    "\u200bSELECT WINS FROM silver_standings",
    "",
    "   ",
    "-- hi\nDROP TABLE silver_standings",
]

LEGIT = [
    "-- hi\nSELECT WINS FROM silver_standings",
    "/*x*/SELECT WINS FROM silver_standings",
    "-- Query: team splits\n-- second line\nSELECT WINS FROM silver_standings",
    "/* multi\nline */ WITH a AS (SELECT 1) SELECT * FROM silver_standings",
    "SELECT WINS FROM silver_standings",
    "SeLeCt WINS FrOm silver_standings",
    "SELECT WINS FROM silver_standings WHERE TEAM='Oct''s team'",
    "SELECT WINS FROM silver_standings LIMIT 1 OFFSET 0",
    "SELECT * FROM (SELECT WINS FROM silver_standings)",
    "WITH a AS (SELECT 1) SELECT * FROM silver_standings",
    "WITH foo AS (SELECT WINS FROM silver_standings) SELECT * FROM foo",
    "SELECT WINS FROM silver_standings;;",
]


def test_rerun_sql_accepts_captured_cte_with_known_physical_source(monkeypatch):
    import shared.tools.league as league

    sql = (
        "WITH celtics_games AS (SELECT game_id, "
        "MAX(CASE WHEN wl = 'W' THEN 1 ELSE 0 END) AS is_win, "
        "SUM(pts) AS game_points FROM silver_hist_gamelogs "
        "WHERE _season = '2024-25' AND team_abbreviation = 'BOS' "
        "GROUP BY game_id) SELECT COUNT(*) AS GAMES, "
        "SUM(is_win) AS WINS, SUM(1 - is_win) AS LOSSES, "
        "SUM(game_points) AS TOTAL_POINTS FROM celtics_games"
    )

    class FakeConnection:
        def execute(self, statement):
            assert statement == "SHOW TABLES"
            return self

        def fetchall(self):
            return [("silver_hist_gamelogs",)]

        def close(self):
            pass

    executed = []

    def fake_executor(connection, query, timeout_seconds):
        executed.append(query)
        return ["GAMES"], [(0,)]

    monkeypatch.setattr(league.store, "connect", lambda **_kwargs: FakeConnection())
    monkeypatch.setattr(league, "_execute_with_timeout", fake_executor)

    result = asyncio.run(league.rerun_sql(sql))

    assert result["ok"] is True
    assert result["sql"] == sql
    assert result["tables"] == ["silver_hist_gamelogs"]
    assert result["rows"] == [{"GAMES": 0}]
    assert executed == [sql]


def test_rerun_sql_rejects_unknown_physical_table_before_execution(monkeypatch):
    import shared.tools.league as league

    class FakeConnection:
        def execute(self, statement):
            assert statement == "SHOW TABLES"
            return self

        def fetchall(self):
            return [("silver_hist_gamelogs",)]

        def close(self):
            pass

    executed = []
    monkeypatch.setattr(league.store, "connect", lambda **_kwargs: FakeConnection())
    monkeypatch.setattr(
        league, "_execute_with_timeout",
        lambda *args: executed.append(args[1]),
    )

    result = asyncio.run(
        league.rerun_sql("SELECT COUNT(*) FROM not_a_declared_table")
    )

    assert result["ok"] is False
    assert result["error"] == "unknown or unavailable tables: not_a_declared_table"
    assert executed == []


@pytest.mark.parametrize("bad", WRITES + STACKED + DISALLOWED_TABLES + NON_SELECT)
def test_validate_rejects_adversarial_sql(bad):
    with pytest.raises(ValueError):
        _validate_readonly_sql(bad, {"silver_standings"})


@pytest.mark.parametrize("good", LEGIT)
def test_validate_accepts_legit_reads(good):
    sql, tables = _validate_readonly_sql(good, {"silver_standings"})
    assert sql
    assert tables == ["silver_standings"]


@pytest.mark.parametrize("bad", WRITES + STACKED + DISALLOWED_TABLES)
def test_rerun_sql_rejects_without_mutation(warehouse, bad):
    out = asyncio.run(rerun_sql(bad))
    assert out["ok"] is False
    assert out["error"]
    assert _count() == 1


def test_rerun_sql_legit_read_returns_rows(warehouse):
    out = asyncio.run(rerun_sql("SELECT TEAM, WINS FROM silver_standings"))
    assert out["ok"] is True
    assert out["tables"] == ["silver_standings"]
    assert out["rows"] == [{"TEAM": "OKC", "WINS": 68}]


@pytest.fixture()
def memory_warehouse(monkeypatch):
    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE silver_standings "
            "(TEAM TEXT, WINS INTEGER, _season TEXT)")
        con.execute(
            "INSERT INTO silver_standings VALUES ('OKC', 68, '2025-26')")

        class SharedConnection:
            def __init__(self, real):
                self._real = real

            @property
            def description(self):
                return self._real.description

            def execute(self, *args, **kwargs):
                return self._real.execute(*args, **kwargs)

            def close(self):
                pass

        monkeypatch.setattr(store, "connect",
                            lambda **_kw: SharedConnection(con))
        yield con
    finally:
        con.close()


@pytest.mark.parametrize("sql,duplicate", [
    ("SELECT 1 AS n, 2 AS n FROM silver_standings", "n"),
    ("SELECT WINS AS n, TEAM AS n FROM silver_standings", "n"),
    ("SELECT COUNT(*), COUNT(*) FROM silver_standings", "count_star()"),
])
def test_rerun_sql_rejects_duplicate_output_names(
        memory_warehouse, sql, duplicate):
    out = asyncio.run(rerun_sql(sql))
    assert out["ok"] is False
    assert "duplicate output column name" in out["error"]
    assert duplicate in out["error"]
    assert "unique alias" in out["error"]
    assert "rows" not in out


def test_rerun_sql_unique_aliases_preserve_values(memory_warehouse):
    out = asyncio.run(rerun_sql(
        "SELECT AVG(WINS) AS avg_w, COUNT(*) AS n FROM silver_standings"))
    assert out["ok"] is True
    assert out["columns"] == ["avg_w", "n"]
    assert out["rows"] == [{"avg_w": 68.0, "n": 1}]
    assert out["tables"] == ["silver_standings"]
    assert out["capped"] is False


def test_rerun_sql_names_differing_only_by_case_are_distinct(
        memory_warehouse):
    out = asyncio.run(rerun_sql(
        "SELECT 1 AS N, 2 AS n FROM silver_standings"))
    assert out["ok"] is True
    assert out["columns"] == ["N", "n"]
    assert out["rows"] == [{"N": 1, "n": 2}]


def test_sql_exec_propagates_duplicate_column_failure(memory_warehouse):
    from shared.tools.sql_exec import sql_exec
    out = asyncio.run(sql_exec.ainvoke(
        {"sql": "SELECT 1 AS n, 2 AS n FROM silver_standings"}))
    assert out["ok"] is False
    assert "duplicate output column name" in out["error"]


def test_rerun_sql_capped_result_carries_total_rows(memory_warehouse):
    con = store.connect()
    try:
        con.execute(
            "INSERT INTO silver_standings "
            "SELECT 'T' || i::TEXT, i, '2025-26' FROM range(2, 260) AS t(i)")
    finally:
        con.close()
    out = asyncio.run(rerun_sql("SELECT TEAM, WINS FROM silver_standings"))
    assert out["ok"] is True
    assert out["capped"] is True
    assert len(out["rows"]) == 200
    assert out["total_rows"] == 259


def test_rerun_sql_uncapped_result_total_rows_matches(memory_warehouse):
    out = asyncio.run(rerun_sql("SELECT TEAM, WINS FROM silver_standings"))
    assert out["ok"] is True
    assert out["capped"] is False
    assert out["total_rows"] == 1


def test_rerun_sql_page_reports_total_rows_and_pages_ordered_results(warehouse):
    con = store.connect()
    try:
        con.execute("INSERT INTO silver_standings VALUES ('BOS', 61, '2025-26'), ('DEN', 57, '2025-26')")
    finally:
        con.close()

    first = asyncio.run(rerun_sql_page(
        "SELECT TEAM, WINS FROM silver_standings ORDER BY WINS DESC", 0, 2))
    assert first["ok"] is True
    assert first["total_rows"] == 3
    assert first["offset"] == 0
    assert first["limit"] == 2
    assert first["returned_rows"] == 2
    assert first["capped"] is True
    assert [row["TEAM"] for row in first["rows"]] == ["OKC", "BOS"]

    second = asyncio.run(rerun_sql_page(
        "SELECT TEAM, WINS FROM silver_standings ORDER BY WINS DESC", 2, 2))
    assert second["ok"] is True
    assert second["total_rows"] == 3
    assert second["returned_rows"] == 1
    assert [row["TEAM"] for row in second["rows"]] == ["DEN"]


def test_rerun_sql_page_rejects_mutation_before_execution(warehouse):
    before = _count()
    result = asyncio.run(rerun_sql_page("DELETE FROM silver_standings", 0, 10))
    assert result["ok"] is False
    assert result["error_kind"] == "read_only"
    assert result["error_type"] == "SqlReadonlyError"
    assert result["error"] in {"write operations are not allowed", "only SELECT/WITH queries are allowed"}
    assert _count() == before


def test_rerun_sql_page_preserves_engine_error_details(warehouse):
    result = asyncio.run(rerun_sql_page("SELECT missing_column FROM silver_standings", 0, 10))
    assert result["ok"] is False
    assert result["error_kind"] == "execution"
    assert result["error_type"]
    assert "missing_column" in result["error"]
    assert "LINE 1:" in result["error"]
    assert result["error_line"] == 1
    assert result["error_column"] >= 1
