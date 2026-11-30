import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import duckdb

import backfill_lineups_deep as bd


def _fixture():
    con = duckdb.connect(":memory:")
    con.execute(
        'CREATE TABLE silver_lineups ("GROUP_ID" VARCHAR, "TEAM_ID" BIGINT,'
        ' "MIN" DOUBLE, _season VARCHAR, _entity VARCHAR)')
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" BIGINT, "MIN" DOUBLE,'
        ' _season VARCHAR)')
    return con


def test_superseded_counts_split_league_wide_from_remnants():
    con = _fixture()
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'lineups:2023-24')")
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, NULL, '2023-24', NULL)")
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'team:1')")
    counts = bd.superseded_row_counts(con, ["2023-24"])
    assert counts["2023-24"] == {"league_wide": 1, "null_remnants": 1}


def test_remove_superseded_keeps_deep_rows_and_unmatched_nulls():
    con = _fixture()
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'lineups:2023-24')")
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, NULL, '2023-24', NULL)")
    con.execute("INSERT INTO silver_lineups VALUES ('g2', 1, NULL, '2023-24', NULL)")
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'team:1')")
    bd.remove_superseded_rows(con, ["2023-24"])
    rows = con.execute(
        "SELECT \"GROUP_ID\", _entity FROM silver_lineups ORDER BY 1").fetchall()
    assert rows == [("g1", "team:1"), ("g2", None)]


def test_remove_superseded_is_idempotent():
    con = _fixture()
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'lineups:2023-24')")
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 10.0, '2023-24', 'team:1')")
    bd.remove_superseded_rows(con, ["2023-24"])
    first = con.execute("SELECT COUNT(*) FROM silver_lineups").fetchone()[0]
    bd.remove_superseded_rows(con, ["2023-24"])
    second = con.execute("SELECT COUNT(*) FROM silver_lineups").fetchone()[0]
    assert first == second == 1


def test_coverage_ratios_full_coverage_reads_point_two():
    con = _fixture()
    con.execute("INSERT INTO silver_lineups VALUES ('g1', 1, 48.0, '2023-24', 'team:1')")
    con.execute("INSERT INTO silver_team_games VALUES (1, 240.0, '2023-24')")
    ratios = bd.coverage_ratios(con, ["2023-24"])
    assert ratios["2023-24"][1] == 48.0 / 240.0
