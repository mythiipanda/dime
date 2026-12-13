import asyncio
import importlib

import duckdb
import pytest

from shared import store
from shared.tools.sql_error_hints import ranked_name_matches, strip_duckdb_name_guesses
from analyst.tools import sql_hints

sql_exec_mod = importlib.import_module("shared.tools.sql_exec")


@pytest.fixture()
def warehouse(monkeypatch, tmp_path):
    wh = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(wh))
    try:
        con.execute("CREATE TABLE silver_standings (TEAM TEXT, WINS INTEGER, _season TEXT)")
        con.execute("INSERT INTO silver_standings VALUES ('OKC', 68, '2025-26')")
        con.execute("CREATE TABLE silver_player_dimension (player_name TEXT, player_id INTEGER)")
        con.execute("INSERT INTO silver_player_dimension VALUES ('Example Player', 1)")
    finally:
        con.close()
    monkeypatch.setenv("DIME_WAREHOUSE", str(wh))
    monkeypatch.setattr(store, "WAREHOUSE", wh, raising=False)
    monkeypatch.setattr(store, "DB_PATH", wh, raising=False)
    monkeypatch.setattr(store, "connect", lambda **_kw: duckdb.connect(str(wh)))
    return wh


def test_ranked_matches_exact_prefix_edit_bounded_and_deterministic():
    candidates = ["silver_player_gamelogs", "silver_player_dimension", "silver_player_season", "silver_standings"]
    assert ranked_name_matches("SILVER_PLAYER_DIMENSION", candidates) == ["silver_player_dimension"]
    assert ranked_name_matches("silver_player_dimensio", candidates) == ["silver_player_dimension"]
    assert ranked_name_matches("silver_player_seasion", candidates, limit=1) == ["silver_player_season"]
    assert ranked_name_matches("silver_player_seasion", candidates, limit=3) == ["silver_player_season"]
    assert ranked_name_matches("silver_player_dimensio", candidates, limit=3) == ranked_name_matches("silver_player_dimensio", list(reversed(candidates)), limit=3)
    assert len(ranked_name_matches("player", [f"player_{suffix}" for suffix in ("a", "b", "c", "d")], limit=3)) == 3


def test_ranked_matches_suppress_short_noise_and_unknown_names():
    assert ranked_name_matches("nat", ["ast", "pts", "team"]) == []
    assert ranked_name_matches("zzzqqq", ["TEAM", "WINS", "_season"]) == []
    assert ranked_name_matches("winz", ["TEAM", "W", "WINS", "_season"]) == ["WINS"]


def test_sql_exec_wrong_column_gets_exact_live_catalog_candidate(warehouse):
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT winz FROM silver_standings"}))
    assert res["ok"] is False
    assert "silver_standings.WINS" in res["recovery_hint"]
    assert res["error"].count("winz") >= 1
    assert "Candidate bindings" not in res["error"]
    assert "LINE 1:" in res["error"]
    assert "table_schema" in res


def test_sql_exec_binder_error_is_not_truncated_before_position(warehouse):
    padding = " OR TEAM = 'noise'" * 12
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT winz FROM silver_standings WHERE TEAM = 'noise'" + padding}))
    assert res["ok"] is False
    assert "LINE 1:" in res["error"]
    assert "^" in res["error"]


def test_sql_exec_wrong_table_uses_live_catalog_not_static_allowlist(warehouse):
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT * FROM silver_player_dimensio"}))
    assert res["ok"] is False
    assert "silver_player_dimensio -> silver_player_dimension" in res["recovery_hint"]
    assert "silver_player_gamelogs" not in res["recovery_hint"]


def test_sql_exec_unknown_column_stays_bounded_without_noise(warehouse):
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT zzzqqq FROM silver_standings"}))
    assert res["ok"] is False
    assert "Did you mean" not in res["recovery_hint"]
    assert "Closest declared matches" not in res["recovery_hint"]
    assert len(res["recovery_hint"]) < 900


def test_sql_exec_literal_heavy_query_reports_column_not_literal_text(warehouse, monkeypatch):
    from analyst.tools.core import register
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_standings": {"TEAM": {"type": "TEXT"}, "WINS": {"type": "INTEGER"}, "_season": {"type": "TEXT"}},
    })
    tool = register()["sql_exec"]
    sql = "SELECT zzzqqq FROM silver_standings WHERE TEAM = 'winz silver_player_dimensio' AND '_season' <> 'not a column'"
    res = asyncio.run(tool.ainvoke({"sql": sql}))
    assert res["ok"] is False
    assert res["schema_hint"]["unresolved_columns"] == [{"column": "zzzqqq"}]
    assert "winz silver_player_dimensio" in res["error"]
    assert "closest" not in res["schema_hint"]["unresolved_columns"][0]


def test_duckdb_name_guess_lines_strip_only_from_parsed_name_errors():
    error = 'Binder Error: Referenced column "winz" not found in FROM clause!\nCandidate bindings: "TEAM"\n\nLINE 1: select winz\n               ^'
    stripped = strip_duckdb_name_guesses(error)
    assert "Candidate bindings" not in stripped
    assert "LINE 1" in stripped
    catalog = 'Catalog Error: Table with name x does not exist!\nDid you mean "noise"?\n\nLINE 1: select x'
    assert "Did you mean" not in strip_duckdb_name_guesses(catalog)
    other = 'driver failure\nCandidate bindings: keep this unparsed context'
    assert strip_duckdb_name_guesses(other) == other
    malformed = 'Binder Error: Referenced column ??? not found\nCandidate bindings: "TEAM"'
    assert strip_duckdb_name_guesses(malformed) == malformed


def test_unparseable_error_passes_through_without_schema_hint():
    error = "warehouse driver exploded: ♞♞♞"
    hint = sql_hints.schema_hint_for_sql_failure("select 1", {"ok": False, "error": error})
    assert hint is None
    generic = sql_exec_mod._binder_hint("select 1", error)
    assert "warehouse_schema" in generic
    assert sql_exec_mod._failure("select 1", error, generic)["error"] == error


def test_hint_generation_fails_open_when_catalog_unavailable(monkeypatch):
    monkeypatch.setattr(sql_exec_mod, "_get_warehouse_schema", lambda: (_ for _ in ()).throw(RuntimeError("catalog down")))
    hint = sql_exec_mod._binder_hint("select zzz from silver_standings", 'Binder Error: Referenced column "zzz" not found')
    assert "warehouse_schema" in hint
    refusal = sql_exec_mod._refusal_hint("select * from silver_missing", "unknown or unavailable tables: silver_missing")
    assert "warehouse_schema" in refusal
    assert "->" not in refusal
