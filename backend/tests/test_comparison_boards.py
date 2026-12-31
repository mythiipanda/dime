import json

import duckdb

from analyst.comparison_boards import lineup_row, player_row, season_end_year, season_start_year, trade_entity
from backend.tests.test_trade_legality import _all_firsts, _roster, _seed
from backend.tests.test_unknown_payroll_tristate import _legality_args, _trade_rows, _use_rows


def test_trade_board_checks_consecutive_firsts_despite_balanced_salaries(monkeypatch, tmp_path):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", 30_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]),
          picks=_all_firsts("BOS") + _all_firsts("MIA"))
    legs = [
        {"from": "BOS", "to": "MIA", "players": ["Alpha One"],
         "picks": [{"year": 2028, "round": 1}, {"year": 2029, "round": 1}]},
        {"from": "MIA", "to": "BOS", "players": "Beta Two"},
    ]
    entity = {"id": "swap", "legs": legs}
    blocked = trade_entity(entity, "2026-27")["cells"]
    assert blocked["legal"]["value"] == "Not legal"
    assert "Stepien" in blocked["legal"]["detail"]
    assert "2028 R1" in blocked["summary"]["value"]
    assert "2029 R1" in blocked["summary"]["value"]
    legs[0]["picks"][1] = {"year": 2030, "round": 1, "protection": "top-4 protected", "swap": True}
    allowed = trade_entity(entity, "2026-27")["cells"]
    assert allowed["legal"]["value"] == "Legal"
    assert "2030 R1 swap (top-4 protected)" in allowed["summary"]["value"]
    assert "2029 R1" not in allowed["summary"]["value"]


def test_trade_board_remains_unresolved_for_partial_payroll(monkeypatch):
    args = _legality_args()
    entity = {"id": "unknown", "legs": json.loads(args["legs"])}
    con = _use_rows(monkeypatch, _trade_rows())
    try:
        cell = trade_entity(entity, args["season"])["cells"]["legal"]
    finally:
        con.close()
    assert cell["value"] is None
    assert cell["reason"] == "trade_legality_unresolved"
    assert "unknown" in cell["detail"]


def test_saved_trade_exceptions_reach_the_legality_engine_without_ui_metadata(monkeypatch, tmp_path):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 20_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 32_000_000)]))
    entity = {"id": "exception", "season": "2026-27", "legs": [
        {"from": "BOS", "to": "MIA", "players": "Alpha One"},
        {"from": "MIA", "to": "BOS", "players": "Beta Two"},
    ], "tpes": [{"team": "BOS", "amount": 4_000_000, "kind": "ordinary",
                  "origin_year": 2026, "exactness": "user_declared"}]}
    cells = trade_entity(entity, "2025-26")["cells"]
    assert cells["legal"]["value"] == "Not legal"
    assert "cannot be combined" in cells["legal"]["detail"]
    assert "BOS uses a $4,000,000 trade exception" in cells["summary"]["value"]
    assert entity["tpes"][0]["exactness"] == "user_declared"


def test_comparison_board_season_conventions_match_warehouse_tables():
    assert season_start_year("2025-26") == 2025
    assert season_end_year("2025-26") == 2026
    assert season_start_year("2024") == 2024
    assert season_end_year("2024") == 2024


def test_player_row_uses_exact_season_label_and_current_snapshot_fallback():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_hist_player_seasons AS SELECT 1628369 AS player_id, 2025 AS season, '2024-25' AS _season, 'Jayson Tatum' AS player_name, 'BOS' AS team_abbreviation, 26.8 AS pts, 72 AS gp, 36.4 AS min, 8.7 AS reb, 6.0 AS ast, 0.582 AS ts_pct, 0.301 AS usg_pct, 9.8 AS net_rating")
    row, sql, params = player_row(con, 1628369, "2024-25")
    assert params == [1628369, "2024-25"]
    assert row is not None
    assert float(row["pts"]) == 26.8
    assert "silver_hist_player_seasons" in sql

    con.execute("CREATE TABLE silver_player_season AS SELECT 1628369 AS PLAYER_ID, 'Jayson Tatum' AS PLAYER, 'BOS' AS TEAM, '2025-26' AS _season, 16.0 AS GP, 32.6 AS MPG, 21.8 AS PPG, 10.0 AS RPG, 5.3 AS APG, 'test' AS _source, '2026-09-10' AS _fetched_at")
    con.execute("CREATE TABLE silver_advanced AS SELECT 1628369 AS PLAYER_ID, '2025-26' AS _season, 32.6 AS MIN, 0.541 AS TS_PCT, 0.29 AS USG_PCT, 10.5 AS NET_RATING, 'test-advanced' AS _source, '2026-09-10' AS _fetched_at")
    row, sql, params = player_row(con, 1628369, "2025-26")
    assert params == [1628369, "2025-26"]
    assert row is not None
    assert row["_current_snapshot"] is True
    assert float(row["pts"]) == 21.8
    assert float(row["ts_pct"]) == 0.541
    assert "silver_player_season" in sql


def test_lineup_row_uses_end_year_regular_season_advanced_slice():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_hist_lineups AS SELECT 2026 AS season, 'regular-season' AS season_type, 'advanced' AS measure_type, 'g1' AS group_id, 'R. Gobert - A. Edwards' AS group_name, 'MIN' AS team_abbreviation, 54 AS gp, 710.0 AS min, 1400 AS poss, 118.0 AS off_rating, 110.1 AS def_rating, 7.9 AS net_rating, 0.59 AS ts_pct, 100.2 AS pace, 0.52 AS reb_pct, 'test' AS _source, '2026-09-10' AS _fetched_at")
    row, sql, params = lineup_row(con, "g1", "2025-26")
    assert params == [2026, "g1"]
    assert row is not None
    assert float(row["net_rating"]) == 7.9
    assert "measure_type = 'advanced'" in sql
