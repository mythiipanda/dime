from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import duckdb
import pytest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))


@pytest.fixture()
def synthetic_warehouse(monkeypatch, tmp_path):
    warehouse = tmp_path / "season-semantics.duckdb"
    con = duckdb.connect(str(warehouse))
    try:
        con.execute(
            "CREATE TABLE silver_hist_standings ("
            "_season VARCHAR, season INTEGER, season_id VARCHAR, team_name VARCHAR, "
            "wins INTEGER, losses INTEGER, win_pct DOUBLE)"
        )
        con.execute(
            "CREATE TABLE silver_hist_gamelogs ("
            "_season VARCHAR, season INTEGER, season_type VARCHAR, "
            "team_abbreviation VARCHAR, wl VARCHAR, game_id VARCHAR)"
        )
        con.execute(
            "CREATE TABLE silver_salaries (season INTEGER, team VARCHAR, salary BIGINT)"
        )
        con.executemany(
            "INSERT INTO silver_hist_standings VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                ("2031-32", 2032, "22031", "Cobalt Foxes", 41, 41, 0.500),
                ("2036-37", 2037, "22036", "Amber Merlins", 48, 34, 0.585),
                ("2042-43", 2043, "22042", "Slate Herons", 52, 30, 0.634),
            ],
        )
        con.executemany(
            "INSERT INTO silver_hist_gamelogs VALUES (?, ?, ?, ?, ?, ?)",
            [
                ("2031-32", 2032, "regular-season", "Cobalt", "W", "r-1"),
                ("2031-32", 2032, "regular-season", "Cobalt", "L", "r-2"),
                ("2031-32", 2032, "playoffs", "Cobalt", "W", "p-1"),
            ],
        )
        con.execute(
            "INSERT INTO silver_salaries VALUES (?, ?, ?)",
            (2032, "Cobalt Foxes", 100000000),
        )
    finally:
        con.close()

    from shared import store
    from shared.tools import league

    monkeypatch.setattr(store, "DB_PATH", warehouse)
    store.warehouse_identity_cache_clear()
    store.warehouse_tables_cache_clear()
    league._clear_warehouse_schema_cache()
    yield warehouse
    league._clear_warehouse_schema_cache()


@pytest.fixture()
def wide_synthetic_warehouse(monkeypatch, tmp_path):
    warehouse = tmp_path / "wide-season-semantics.duckdb"
    con = duckdb.connect(str(warehouse))
    leading = [
        "team_city VARCHAR", "team_name VARCHAR", "wins INTEGER",
        "losses INTEGER", "win_pct DOUBLE",
        *(f"filler_{index:02d} INTEGER" for index in range(1, 36)),
    ]
    trailing = [
        "_season VARCHAR", "season_id VARCHAR", "season_type VARCHAR",
        "_source VARCHAR", "_fetched_at VARCHAR",
    ]
    try:
        con.execute(
            "CREATE TABLE silver_hist_standings ("
            + ", ".join([*leading, *trailing]) + ")"
        )
        con.execute(
            "INSERT INTO silver_hist_standings "
            "(team_city, team_name, wins, losses, win_pct, _season, "
            "season_id, season_type, _source, _fetched_at) "
            "VALUES ('Boston', 'Celtics', 51, 31, 0.622, '2021-22', "
            "'22021', 'regular-season', 'synthetic', '2026-10-28')"
        )
    finally:
        con.close()

    from shared import store
    from shared.tools import league

    monkeypatch.setattr(store, "DB_PATH", warehouse)
    store.warehouse_identity_cache_clear()
    store.warehouse_tables_cache_clear()
    league._clear_warehouse_schema_cache()
    yield warehouse
    league._clear_warehouse_schema_cache()


@pytest.fixture()
def unit_synthetic_warehouse(monkeypatch, tmp_path):
    warehouse = tmp_path / "unit-semantics.duckdb"
    con = duckdb.connect(str(warehouse))
    try:
        con.execute(
            "CREATE TABLE silver_hist_player_seasons ("
            "player_id INTEGER, season INTEGER, _season VARCHAR, "
            "gp INTEGER, gp_total INTEGER, "
            "PTS DOUBLE, REB DOUBLE, AST DOUBLE, "
            "PTS_TOTAL DOUBLE, REB_TOTAL DOUBLE, AST_TOTAL DOUBLE)"
        )
        con.execute(
            "INSERT INTO silver_hist_player_seasons VALUES "
            "(42, 2091, '2090-91', 6, 6, 11.8, 2.3, 4.1, 71.0, 14.0, 25.0)"
        )
        con.execute(
            "CREATE TABLE silver_player_season ("
            "PLAYER_ID INTEGER, GP INTEGER, PPG DOUBLE, RPG DOUBLE, "
            "APG DOUBLE)"
        )
        con.execute(
            "INSERT INTO silver_player_season VALUES "
            "(42, 6, 11.8, 2.3, 4.1)"
        )
        con.execute(
            "CREATE TABLE silver_leaders_pts ("
            "PLAYER_ID INTEGER, GP INTEGER, _season VARCHAR, PTS INTEGER, "
            "REB INTEGER, AST INTEGER, _source VARCHAR)"
        )
        con.execute(
            "INSERT INTO silver_leaders_pts VALUES "
            "(42, 6, '2090-91', 71, 14, 25, 'synthetic')"
        )
        for table in ("silver_leaders_reb", "silver_leaders_ast"):
            con.execute(
                f"CREATE TABLE {table} (PLAYER_ID INTEGER, PTS INTEGER, "
                "REB INTEGER, AST INTEGER)"
            )
            con.execute(
                f"INSERT INTO {table} VALUES (42, 71, 14, 25)"
            )
    finally:
        con.close()

    from shared import store
    from shared.tools import league

    monkeypatch.setattr(store, "DB_PATH", warehouse)
    store.warehouse_identity_cache_clear()
    store.warehouse_tables_cache_clear()
    league._clear_warehouse_schema_cache()
    yield warehouse
    league._clear_warehouse_schema_cache()


def run_sql(sql: str) -> dict:
    from shared.tools.sql_exec import sql_exec

    return asyncio.run(sql_exec.ainvoke({"sql": sql}))


def annotate(sql: str | None, rows: list[dict], columns: list[str],
             table: str, schema_columns: list[str]) -> dict:
    from shared.tools.season_semantics import annotate_result, annotate_schema

    schema = annotate_schema({
        "tables": {table: {name: {"type": "VARCHAR", "unit": "", "note": ""}
                           for name in schema_columns}}
    })
    return annotate_result({
        "ok": True,
        "rows": rows,
        "columns": columns,
        "sql": sql,
        "meta": {"tables": [table]},
    }, schema)["season_semantics"]


def test_sql_exec_does_not_offer_a_season_argument() -> None:
    from shared.tools.sql_exec import sql_exec

    schema = sql_exec.args_schema.model_json_schema()
    assert "season" not in schema["properties"]


def test_sql_exec_cannot_certify_a_requested_season_its_sql_does_not_enforce(
        synthetic_warehouse) -> None:
    from shared.tools.sql_exec import sql_exec

    sql = "SELECT team_name, _season FROM silver_hist_standings ORDER BY _season"
    result = asyncio.run(sql_exec.ainvoke({"sql": sql, "season": "2099-00"}))

    assert result["ok"] is True
    assert "season" not in result["meta"]
    assert {row["_season"] for row in result["rows"]} == {
        "2031-32", "2036-37", "2042-43"}
    labels = {
        item["season_label"]
        for item in result["season_semantics"]["resolved_labels"]}
    assert labels == {"2031-32", "2036-37", "2042-43"}


def test_sql_exec_preserves_a_season_the_sql_really_filters(
        synthetic_warehouse) -> None:
    sql = (
        "SELECT team_name, _season FROM silver_hist_standings "
        "WHERE _season = '2036-37'"
    )
    result = run_sql(sql)

    assert result["ok"] is True
    assert "season" not in result["meta"]
    assert result["rows"] == [{"team_name": "Amber Merlins", "_season": "2036-37"}]
    labels = {
        item["season_label"]
        for item in result["season_semantics"]["resolved_labels"]}
    assert labels == {"2036-37"}


def test_sql_exec_uses_full_schema_for_hidden_canonical_season(
        wide_synthetic_warehouse) -> None:
    sql = (
        "SELECT _season, season_id, season_type, wins, losses "
        "FROM silver_hist_standings"
    )
    result = run_sql(sql)

    assert result["ok"] is True
    assert result["sql"] == sql
    assert result["columns"] == [
        "_season", "season_id", "season_type", "wins", "losses"]
    assert result["rows"] == [{
        "_season": "2021-22", "season_id": "22021",
        "season_type": "regular-season", "wins": 51, "losses": 31,
    }]
    semantics = result["season_semantics"]
    assert any(
        item["column"] == "_season" and item["attribution_supported"]
        for item in semantics["season_columns"])
    assert any(
        item["column"] == "_season" and item["season_label"] == "2021-22"
        for item in semantics["resolved_labels"])


def test_sql_exec_preserves_hist_per_game_values_and_query(
        unit_synthetic_warehouse) -> None:
    sql = (
        "SELECT player_id, PTS, REB, AST FROM silver_hist_player_seasons "
        "WHERE season = 2091"
    )
    result = run_sql(sql)

    assert result["ok"] is True
    assert result["sql"] == sql
    assert result["columns"] == ["player_id", "PTS", "REB", "AST"]
    assert result["rows"] == [{
        "player_id": 42, "PTS": 11.8, "REB": 2.3, "AST": 4.1,
    }]


def test_sql_exec_exposes_cumulative_values_without_rewriting_either_basis(
        unit_synthetic_warehouse) -> None:
    hist_sql = (
        "SELECT player_id, gp, pts, reb, ast FROM silver_hist_player_seasons "
        "WHERE player_id = 42 AND season = 2091"
    )
    totals_sql = (
        "SELECT PLAYER_ID, GP, PTS, REB, AST FROM silver_leaders_pts "
        "WHERE PLAYER_ID = 42 AND _season = '2090-91'"
    )
    hist = run_sql(hist_sql)
    totals = run_sql(totals_sql)

    assert hist["ok"] and hist["sql"] == hist_sql
    assert hist["columns"] == ["player_id", "gp", "PTS", "REB", "AST"]
    assert hist["rows"] == [{
        "player_id": 42, "gp": 6, "PTS": 11.8, "REB": 2.3, "AST": 4.1,
    }]
    assert totals["ok"] and totals["sql"] == totals_sql
    assert totals["columns"] == ["PLAYER_ID", "GP", "PTS", "REB", "AST"]
    assert totals["rows"] == [{
        "PLAYER_ID": 42, "GP": 6, "PTS": 71, "REB": 14, "AST": 25,
    }]
    assert hist["rows"][0]["PTS"] * hist["rows"][0]["gp"] != totals["rows"][0]["PTS"]


def test_sql_exec_carries_proven_column_units(
        unit_synthetic_warehouse) -> None:
    hist_sql = (
        "SELECT player_id, gp, PTS, REB, AST "
        "FROM silver_hist_player_seasons WHERE player_id = 42"
    )
    total_sql = (
        "SELECT PLAYER_ID, GP, PTS, REB, AST "
        "FROM silver_leaders_pts WHERE PLAYER_ID = 42"
    )
    hist = run_sql(hist_sql)
    totals = run_sql(total_sql)

    assert hist["rows"] == [{
        "player_id": 42, "gp": 6, "PTS": 11.8, "REB": 2.3, "AST": 4.1,
    }]
    hist_sem = hist["declared_column_semantics"]
    assert {name: hist_sem[name]["unit"] for name in ("PTS", "REB", "AST")} == {
        "PTS": "points_per_game",
        "REB": "rebounds_per_game",
        "AST": "assists_per_game",
    }
    assert "per_mode='pergame'" in hist_sem["PTS"]["note"]
    assert "not cumulative totals" in hist_sem["PTS"]["note"]

    assert totals["rows"] == [{
        "PLAYER_ID": 42, "GP": 6, "PTS": 71, "REB": 14, "AST": 25,
    }]
    tot_sem = totals["declared_column_semantics"]
    assert {name: tot_sem[name]["unit"] for name in ("PTS", "REB", "AST")} == {
        "PTS": "total_points",
        "REB": "total_rebounds",
        "AST": "total_assists",
    }
    assert "PerMode48.default='Totals'" in tot_sem["PTS"]["note"]


def test_sql_exec_carries_hist_exact_totals(
        unit_synthetic_warehouse) -> None:
    hist_sql = (
        "SELECT player_id, gp, gp_total, PTS, PTS_TOTAL, REB_TOTAL, AST_TOTAL "
        "FROM silver_hist_player_seasons WHERE player_id = 42"
    )
    hist = run_sql(hist_sql)
    assert hist["rows"] == [{
        "player_id": 42, "gp": 6, "gp_total": 6,
        "PTS": 11.8, "PTS_TOTAL": 71.0, "REB_TOTAL": 14.0, "AST_TOTAL": 25.0,
    }]
    sem = hist["declared_column_semantics"]
    assert {name: sem[name]["unit"] for name in ("PTS", "PTS_TOTAL", "REB_TOTAL", "AST_TOTAL", "gp_total")} == {
        "PTS": "points_per_game",
        "PTS_TOTAL": "total_points",
        "REB_TOTAL": "total_rebounds",
        "AST_TOTAL": "total_assists",
        "gp_total": "games",
    }
    assert sem["gp"]["unit"] == "games_played"
    assert "sportsdataverse totals slice" in sem["PTS_TOTAL"]["note"]
    assert "sportsdataverse totals slice" in sem["REB_TOTAL"]["note"]
    assert "sportsdataverse totals slice" in sem["AST_TOTAL"]["note"]
    assert "sportsdataverse totals slice" in sem["gp_total"]["note"]
    assert "per_mode='pergame'" in sem["PTS"]["note"]


def test_sql_exec_preserves_existing_per_game_fields_and_unmapped_leaders(
        unit_synthetic_warehouse) -> None:
    player = run_sql(
        "SELECT PPG, RPG, APG FROM silver_player_season WHERE PLAYER_ID = 42"
    )
    assert player["rows"] == [{"PPG": 11.8, "RPG": 2.3, "APG": 4.1}]
    psem = player["declared_column_semantics"]
    assert {k: psem[k]["unit"] for k in ("PPG", "RPG", "APG")} == {
        "PPG": "points_per_game",
        "RPG": "rebounds_per_game",
        "APG": "assists_per_game",
    }

    for table in ("silver_leaders_reb", "silver_leaders_ast"):
        res = run_sql(
            f"SELECT PTS, REB, AST FROM {table} WHERE PLAYER_ID = 42"
        )
        assert res["rows"] == [{"PTS": 71, "REB": 14, "AST": 25}]
        assert not {"PTS", "REB", "AST"}.intersection(
            res["declared_column_semantics"])


@pytest.mark.parametrize("sql", [
    "SELECT PTS AS PTS, REB AS pts FROM silver_hist_player_seasons",
    "SELECT PTS * 2 AS PTS FROM silver_hist_player_seasons",
    "SELECT SUM(PTS) AS PTS FROM silver_hist_player_seasons",
    "SELECT h.PTS FROM silver_hist_player_seasons h "
    "JOIN silver_leaders_pts l USING (PLAYER_ID)",
    "WITH rates AS (SELECT PTS FROM silver_hist_player_seasons) "
    "SELECT PTS FROM rates",
    "SELECT * FROM silver_hist_player_seasons",
    "SELECT PTS FROM silver_hist_player_seasons "
    "UNION ALL SELECT PTS FROM silver_leaders_pts",
])
def test_sql_exec_does_not_guess_units_for_unsupported_projections(
        unit_synthetic_warehouse, sql: str) -> None:
    res = run_sql(sql)
    assert not {"PTS", "PTS_1", "player_points"}.intersection(
        res["declared_column_semantics"])


@pytest.mark.parametrize("sql,duplicate", [
    ("SELECT PTS AS player_points, REB AS player_points "
     "FROM silver_hist_player_seasons", "player_points"),
    ("SELECT PTS, PTS FROM silver_hist_player_seasons", "PTS"),
])
def test_sql_exec_refuses_exact_duplicate_output_columns(
        unit_synthetic_warehouse, sql: str, duplicate: str) -> None:
    res = run_sql(sql)
    assert res["ok"] is False
    message = str(res["error"])
    assert "duplicate output column name" in message
    assert duplicate in message
    assert "unique alias" in message


def test_actual_sql_exec_resolves_generic_off_by_one_shape_and_preserves_raw(
        synthetic_warehouse) -> None:
    sql = (
        "SELECT season_id, _season, season, team_name "
        "FROM silver_hist_standings ORDER BY season_id")
    result = run_sql(sql)
    assert result["ok"] is True
    assert result["columns"] == ["season_id", "_season", "season", "team_name"]
    assert result["sql"] == sql
    assert result["rows"][0] == {
        "season_id": "22031", "_season": "2031-32",
        "season": 2032, "team_name": "Cobalt Foxes",
    }
    semantics = result["season_semantics"]
    assert semantics["query_attribution"]["mode"] == "supported"
    labels = {
        str(item["observed"]): item["season_label"]
        for item in semantics["resolved_labels"] if item["column"] == "season_id"
    }
    assert labels == {"22031": "2031-32", "22036": "2036-37", "22042": "2042-43"}
    assert labels["22031"] != "2030-31"
    assert semantics["contradictions"] == []


def test_actual_sql_exec_end_year_and_canonical_agree(synthetic_warehouse) -> None:
    sql = (
        "SELECT season_type, _season, season, COUNT(*) AS rows, "
        "COUNT(DISTINCT game_id) AS distinct_games "
        "FROM silver_hist_gamelogs WHERE _season='2031-32' "
        "GROUP BY season_type, _season, season")
    result = run_sql(sql)
    assert result["ok"] is True
    semantics = result["season_semantics"]
    labels = {
        (item["column"], str(item["observed"])): item["season_label"]
        for item in semantics["resolved_labels"]
    }
    assert labels[("_season", "2031-32")] == "2031-32"
    assert labels[("season", "2032")] == "2031-32"
    columns = {item["column"]: item for item in semantics["season_columns"]}
    assert columns["season_type"]["encoding"] == "season_phase"
    assert semantics["contradictions"] == []


def test_wide_sql_alias_and_literal_outputs_stay_unresolved(
        wide_synthetic_warehouse) -> None:
    alias = run_sql(
        "SELECT _season AS season_id FROM silver_hist_standings")
    literal = run_sql(
        "SELECT '2021-22' AS _season FROM silver_hist_standings")

    assert alias["ok"] and alias["season_semantics"]["resolved_labels"] == []
    assert alias["season_semantics"]["season_columns"][0][
        "attribution_supported"] is False
    assert literal["ok"] and literal["season_semantics"]["resolved_labels"] == []
    assert literal["season_semantics"]["season_columns"][0][
        "attribution_supported"] is False


def test_wide_sql_duplicate_outputs_are_refused(
        wide_synthetic_warehouse) -> None:
    duplicate = run_sql(
        "SELECT 2021 AS season_id, season_id "
        "FROM silver_hist_standings")

    assert duplicate["ok"] is False
    assert "duplicate output column name" in duplicate["error"]
    assert "season_id" in duplicate["error"]
    assert "unique alias" in duplicate["error"]
    assert not duplicate["rows"]
    assert "season_semantics" not in duplicate


def test_cte_and_join_results_stay_unresolved(synthetic_warehouse) -> None:
    cte = run_sql(
        "WITH standings AS (SELECT season_id FROM silver_hist_standings) "
        "SELECT season_id FROM standings"
    )
    joined = run_sql(
        "SELECT s.season_id FROM silver_hist_standings s "
        "JOIN silver_salaries x ON true"
    )

    for result in (cte, joined):
        assert result["ok"] is True
        assert result["season_semantics"]["query_attribution"]["mode"] == "unresolved"
        assert result["season_semantics"]["resolved_labels"] == []


def test_actual_duplicate_output_columns_are_refused(synthetic_warehouse) -> None:
    result = run_sql(
        "SELECT 2025 AS season, season FROM silver_hist_standings LIMIT 1")
    assert result["ok"] is False
    assert "duplicate output column name" in result["error"]
    assert "season" in result["error"]
    assert "unique alias" in result["error"]
    assert not result["rows"]
    assert "season_semantics" not in result


def test_duplicate_output_name_unit_refusal() -> None:
    semantics = annotate(
        "SELECT 2025 AS season, season FROM silver_hist_standings",
        [{"season": 2025}], ["season"], "silver_hist_standings",
        ["season", "season_id"])
    assert semantics["resolved_labels"] == []
    column = semantics["season_columns"][0]
    assert column["attribution_supported"] is False
    assert column["reason"] == "duplicate output column name"


def test_row_index_after_unlabeled_rows() -> None:
    semantics = annotate(
        "SELECT _season, season FROM silver_hist_gamelogs",
        [{"_season": None, "season": None},
         {"_season": "2031-32", "season": 2031}],
        ["_season", "season"], "silver_hist_gamelogs",
        ["_season", "season"])
    assert semantics["contradictions"][0]["row"] == 1


def test_renamed_alias_star_and_missing_sql_are_unresolved() -> None:
    renamed = annotate(
        "SELECT season_id AS season FROM silver_hist_standings",
        [{"season": 22031}], ["season"], "silver_hist_standings",
        ["season", "season_id"])
    star = annotate(
        "SELECT * FROM silver_hist_standings",
        [{"season_id": "22031", "season": 2032}],
        ["season_id", "season"], "silver_hist_standings",
        ["season_id", "season"])
    missing = annotate(
        None, [{"season": 2032}], ["season"], "silver_hist_standings",
        ["season"])
    assert renamed["resolved_labels"] == []
    assert renamed["season_columns"][0]["reason"].startswith("renamed direct alias")
    assert star["resolved_labels"] == []
    assert star["query_attribution"]["mode"] == "unresolved"
    assert missing["resolved_labels"] == []
    assert missing["query_attribution"]["lineage_proven"] is False
    assert "missing SQL text" in missing["ambiguities"][0]["reason"]


@pytest.mark.parametrize("table,source,output,unit,value", [
    ("silver_hist_player_seasons", "PTS", "player_points", "points_per_game", 11.8),
    ("silver_player_season", "PPG", "PTS", "points_per_game", 11.8),
    ("silver_leaders_pts", "PTS", "TOTAL_PTS", "total_points", 71),
    ("silver_hist_player_seasons", "PTS", "TOTAL_PTS", "points_per_game", 11.8),
    ("silver_hist_player_seasons", "PTS_TOTAL", "tot_points", "total_points", 71.0),
    ("silver_hist_player_seasons", "GP_TOTAL", "games_cnt", "games", 6),
])
def test_sql_direct_alias_preserves_source_unit(
        unit_synthetic_warehouse, table, source, output, unit, value):
    sql = f"SELECT s.{source} AS {output} FROM {table} s"
    result = run_sql(sql)
    assert result["rows"] == [{output: value}]
    metadata = result["declared_column_semantics"][output]
    assert metadata["unit"] == unit
    assert metadata["note"]
    assert metadata["column"] == source
    assert metadata["output_column"] == output
    assert metadata["table"] == table


@pytest.mark.parametrize("sql", [
    "SELECT wrong.PTS AS player_points FROM rates",
    "SELECT missing AS player_points FROM rates",
    "SELECT PTS AS player_points FROM unknown_source",
])
def test_direct_alias_requires_declared_source(sql):
    from shared.tools.season_semantics import annotate_result
    result = annotate_result({
        "sql": sql, "columns": ["player_points"], "rows": [{"player_points": 11.8}],
        "meta": {"tables": ["rates"]},
    }, {"tables": {"rates": {"PTS": {"unit": "points_per_game", "note": "source"}}}})
    assert result["declared_column_semantics"] == {}


def test_canonical_label_annotation_states_warehouse_wide_uniformity():
    from shared.tools.season_semantics import CANONICAL_LABEL, _ENCODINGS
    note = _ENCODINGS[CANONICAL_LABEL]["note"]
    assert "nearly every silver table" in note
    assert "works warehouse-wide" in note


def test_end_year_numeric_annotation_names_season_label_duplicate():
    from shared.tools.season_semantics import END_YEAR_NUMERIC, _ENCODINGS
    note = _ENCODINGS[END_YEAR_NUMERIC]["note"]
    assert "_season" in note
    assert "YYYY-YY" in note
    assert "2025 means the 2024-25 season" in note


def test_unknown_encoded_season_column_points_at_season_label_on_same_table():
    from shared.tools.season_semantics import _annotation
    sem = _annotation("silver_unmapped_table", "season")
    assert sem is not None
    assert sem.get("ambiguous") is True
    assert "`_season` on the same table carries the season" in sem["note"]


def test_cap_room_schema_annotation_separates_projection_and_derivation_seasons():
    from shared.tools.season_semantics import (
        DERIVATION_INPUT_SEASON, PROJECTED_CAP_SEASON, _annotation)

    projected = _annotation("silver_cap_room", "CAP_SEASON")
    provenance = _annotation("silver_cap_room", "_season")

    assert projected is not None
    assert projected["encoding"] == PROJECTED_CAP_SEASON
    assert projected["row_grain"] == "one team-projected-cap-season planning row"
    assert "semantic projection season" in projected["note"]
    assert "not current-season payroll or cap-position truth" in projected["note"]
    assert "seed_free_agents.py" in projected["source"]
    assert provenance is not None
    assert provenance["encoding"] == DERIVATION_INPUT_SEASON
    assert "derivation/input provenance season" in provenance["note"]
    assert "CAP_SEASON carries the semantic projection season" in provenance["note"]
    assert "FetchMeta(season=FA_SEASON)" in provenance["source"]


def test_cap_room_result_resolves_cap_season_without_provenance_contradiction():
    semantics = annotate(
        "SELECT CAP_SEASON, _season FROM silver_cap_room",
        [{"CAP_SEASON": "2027-28", "_season": "2026-27"}],
        ["CAP_SEASON", "_season"], "silver_cap_room",
        ["CAP_SEASON", "_season"])

    columns = {item["column"]: item for item in semantics["season_columns"]}
    assert columns["CAP_SEASON"]["encoding"] == "projected_cap_season"
    assert columns["_season"]["encoding"] == "derivation_input_season"
    assert semantics["resolved_labels"] == [{
        "table": "silver_cap_room",
        "column": "CAP_SEASON",
        "encoding": "projected_cap_season",
        "observed": "2027-28",
        "season_label": "2027-28",
    }]
    assert semantics["contradictions"] == []


def test_join_output_in_single_table_unit_propagates():
    from shared.tools.season_semantics import annotate_result
    result = annotate_result({
        "sql": "SELECT s.PLAYER_NAME, s.SALARY, g.PTS FROM silver_salaries s JOIN silver_gamelogs g ON s.PLAYER_ID = g.PLAYER_ID",
        "columns": ["PLAYER_NAME", "SALARY", "PTS"],
        "rows": [{"PLAYER_NAME": "Alpha", "SALARY": 1000, "PTS": 20}],
        "meta": {"tables": ["silver_salaries", "silver_gamelogs"]},
    }, {"tables": {
        "silver_salaries": {"PLAYER_NAME": {"unit": "", "note": ""}, "SALARY": {"unit": "usd_dollars", "note": ""}},
        "silver_gamelogs": {"PTS": {"unit": "total_points", "note": ""}},
    }})
    declared = result["declared_column_semantics"]
    assert declared.get("SALARY", {}).get("unit") == "usd_dollars"
    assert declared.get("PTS", {}).get("unit") == "total_points"


def test_join_output_column_in_two_tables_with_same_unit_propagates():
    from shared.tools.season_semantics import annotate_result
    result = annotate_result({
        "sql": "SELECT a.SALARY FROM silver_salaries a JOIN silver_hist_salaries b ON a.PLAYER_NAME = b.PLAYER_NAME",
        "columns": ["SALARY"],
        "rows": [{"SALARY": 1000}],
        "meta": {"tables": ["silver_salaries", "silver_hist_salaries"]},
    }, {"tables": {
        "silver_salaries": {"SALARY": {"unit": "usd_dollars", "note": ""}},
        "silver_hist_salaries": {"SALARY": {"unit": "usd_dollars", "note": ""}},
    }})
    assert result["declared_column_semantics"].get("SALARY", {}).get("unit") == "usd_dollars"


def test_join_output_column_in_two_tables_with_divergent_units_stays_undeclared():
    from shared.tools.season_semantics import annotate_result
    result = annotate_result({
        "sql": "SELECT a.AMOUNT FROM offers a JOIN cap_holds b ON a.id = b.id",
        "columns": ["AMOUNT"],
        "rows": [{"AMOUNT": 1000}],
        "meta": {"tables": ["offers", "cap_holds"]},
    }, {"tables": {
        "offers": {"AMOUNT": {"unit": "usd_dollars", "note": ""}},
        "cap_holds": {"AMOUNT": {"unit": "usd_millions", "note": ""}},
    }})
    assert "AMOUNT" not in result["declared_column_semantics"]


def test_single_table_behavior_unchanged_by_join_fallback():
    from shared.tools.season_semantics import annotate_result
    result = annotate_result({
        "sql": "SELECT PTS FROM rates",
        "columns": ["PTS"],
        "rows": [{"PTS": 11.8}],
        "meta": {"tables": ["rates"]},
    }, {"tables": {"rates": {"PTS": {"unit": "points_per_game", "note": ""}}}})
    assert result["declared_column_semantics"].get("PTS", {}).get("unit") == "points_per_game"
