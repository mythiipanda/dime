import duckdb

from analyst.comparison_boards import lineup_row, player_row, season_end_year, season_start_year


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
