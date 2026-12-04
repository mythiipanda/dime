import duckdb
import pytest

from scripts.totals_consistency import (
    check_totals_consistency, check_player_pts_consistency,
    check_player_min_consistency, check_team_pts_min_consistency,
    check_team_poss_consistency, MIN_REL_TOL, POSS_REL_TOL,
)


def make_con():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_hist_player_seasons (player_id INT, season INT, team_abbreviation VARCHAR, gp INT, min DOUBLE, pts DOUBLE)")
    con.execute("CREATE TABLE silver_player_gamelogs (Player_ID INT, Game_ID VARCHAR, MIN DOUBLE, PTS DOUBLE, _season VARCHAR)")
    con.execute("CREATE TABLE silver_hist_team_seasons (team_id INT, _season VARCHAR, season_type VARCHAR, measure_type VARCHAR, per_mode VARCHAR, pts DOUBLE, min DOUBLE, poss DOUBLE)")
    con.execute("CREATE TABLE silver_hist_gamelogs (team_id INT, _season VARCHAR, season_type VARCHAR, pts DOUBLE, min DOUBLE, fga DOUBLE, fta DOUBLE, oreb DOUBLE, tov DOUBLE)")
    return con


def seed_player(con, pid, season_int, season_label, n_games, pts_per, min_per):
    gp = n_games
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (?, ?, 'BOS', ?, ?, ?)",
                [pid, season_int, gp, min_per, pts_per])
    for g in range(n_games):
        con.execute("INSERT INTO silver_player_gamelogs VALUES (?, ?, ?, ?, ?)",
                    [pid, f"0022300{g:02d}", min_per, pts_per, season_label])


def test_consistent_player_data_passes():
    con = make_con()
    seed_player(con, 1, 2025, "2024-25", 10, 20, 30)
    assert check_player_pts_consistency(con) == []
    assert check_player_min_consistency(con) == []


def test_perturbed_gamelog_pts_flagged_exactly():
    con = make_con()
    seed_player(con, 1, 2025, "2024-25", 10, 20, 30)
    seed_player(con, 2, 2025, "2024-25", 10, 15, 25)
    con.execute("UPDATE silver_player_gamelogs SET PTS = PTS + 100 WHERE Player_ID = 2 AND Game_ID = '002230000'")
    problems = check_player_pts_consistency(con)
    assert len(problems) == 1
    assert "player 2" in problems[0]


def test_missing_gamelog_rows_flagged():
    con = make_con()
    seed_player(con, 1, 2025, "2024-25", 10, 20, 30)
    con.execute("DELETE FROM silver_player_gamelogs WHERE Game_ID IN ('002230000','002230001','002230002','002230003')")
    assert check_player_pts_consistency(con) != []


def test_traded_player_multi_team_rows_sum_correctly():
    con = make_con()
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (5, 2025, 'BOS', 5, 30.0, 20.0)")
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (5, 2025, 'LAL', 5, 30.0, 20.0)")
    for g in range(10):
        con.execute("INSERT INTO silver_player_gamelogs VALUES (5, ?, 30.0, 20.0, '2024-25')", [f"0022300{g:03d}"])
    assert check_player_pts_consistency(con) == []
    assert check_player_min_consistency(con) == []


def test_minutes_within_tolerance_passes_outside_fails():
    con = make_con()
    seed_player(con, 1, 2025, "2024-25", 10, 20, 30)
    con.execute("UPDATE silver_player_gamelogs SET MIN = MIN * ?", [1.0 + MIN_REL_TOL * 0.5])
    assert check_player_min_consistency(con) == []
    con2 = make_con()
    seed_player(con2, 1, 2025, "2024-25", 10, 20, 30)
    con2.execute("UPDATE silver_player_gamelogs SET MIN = MIN * ?", [1.0 + MIN_REL_TOL * 2])
    assert check_player_min_consistency(con2) != []


def test_team_consistent_passes():
    con = make_con()
    con.execute("INSERT INTO silver_hist_team_seasons VALUES (1, '2024-25', 'regular-season', 'base', 'totals', 2000.0, 480.0, NULL)")
    for g in range(10):
        con.execute("INSERT INTO silver_hist_gamelogs VALUES (1, '2024-25', 'regular-season', 200.0, 240.0, 80, 20, 10, 12)")
    assert check_team_pts_min_consistency(con) == []


def test_team_pts_mismatch_flagged_with_season_type():
    con = make_con()
    con.execute("INSERT INTO silver_hist_team_seasons VALUES (1, '2024-25', 'regular-season', 'base', 'totals', 2000.0, 480.0, NULL)")
    con.execute("INSERT INTO silver_hist_team_seasons VALUES (1, '2024-25', 'playoffs', 'base', 'totals', 400.0, 96.0, NULL)")
    for g in range(10):
        con.execute("INSERT INTO silver_hist_gamelogs VALUES (1, '2024-25', 'regular-season', 200.0, 240.0, 80, 20, 10, 12)")
    for g in range(2):
        con.execute("INSERT INTO silver_hist_gamelogs VALUES (1, '2024-25', 'playoffs', 150.0, 240.0, 80, 20, 10, 12)")
    problems = check_team_pts_min_consistency(con)
    assert len(problems) == 1
    assert "playoffs" in problems[0]


def test_team_multiplicative_slices_do_not_inflate():
    con = make_con()
    for mt in ("base", "advanced", "defense", "misc"):
        for pm in ("totals", "pergame"):
            con.execute("INSERT INTO silver_hist_team_seasons VALUES (1, '2024-25', 'regular-season', ?, ?, 2000.0, 480.0, 800.0)", [mt, pm])
    for g in range(10):
        con.execute("INSERT INTO silver_hist_gamelogs VALUES (1, '2024-25', 'regular-season', 200.0, 240.0, 80, 20, 10, 12)")
    assert check_team_pts_min_consistency(con) == []


def test_poss_estimate_within_tolerance():
    con = make_con()
    poss_est = 80 + 0.44 * 20 - 10 + 12
    total_poss = poss_est * 10
    con.execute("INSERT INTO silver_hist_team_seasons VALUES (1, '2024-25', 'regular-season', 'advanced', 'totals', NULL, NULL, ?)", [total_poss])
    for g in range(10):
        con.execute("INSERT INTO silver_hist_gamelogs VALUES (1, '2024-25', 'regular-season', 200.0, 240.0, 80, 20, 10, 12)")
    assert check_team_poss_consistency(con) == []
    con.execute("UPDATE silver_hist_team_seasons SET poss = poss * 1.5")
    assert check_team_poss_consistency(con) != []


def test_missing_tables_yield_no_problems():
    con = duckdb.connect(":memory:")
    assert check_player_pts_consistency(con) == []
    assert check_team_pts_min_consistency(con) == []


def test_full_check_deterministic(tmp_path):
    path = tmp_path / "wh.duckdb"
    wh = duckdb.connect(str(path))
    wh.execute("CREATE TABLE silver_hist_player_seasons (player_id INT, season INT, team_abbreviation VARCHAR, gp INT, min DOUBLE, pts DOUBLE)")
    wh.execute("CREATE TABLE silver_player_gamelogs (Player_ID INT, Game_ID VARCHAR, MIN DOUBLE, PTS DOUBLE, _season VARCHAR)")
    wh.execute("CREATE TABLE silver_hist_team_seasons (team_id INT, _season VARCHAR, season_type VARCHAR, measure_type VARCHAR, per_mode VARCHAR, pts DOUBLE, min DOUBLE, poss DOUBLE)")
    wh.execute("CREATE TABLE silver_hist_gamelogs (team_id INT, _season VARCHAR, season_type VARCHAR, pts DOUBLE, min DOUBLE, fga DOUBLE, fta DOUBLE, oreb DOUBLE, tov DOUBLE)")
    wh.execute("INSERT INTO silver_hist_player_seasons VALUES (1, 2025, 'BOS', 10, 30.0, 20.0)")
    for g in range(10):
        pts = 20.0 + (50.0 if g == 0 else 0.0)
        wh.execute("INSERT INTO silver_player_gamelogs VALUES (1, ?, 30.0, ?, '2024-25')", [f"0022300{g:03d}", pts])
    wh.close()
    a = check_totals_consistency(path)
    b = check_totals_consistency(path)
    assert a == b
    assert any("player 1" in p for p in a)


def test_minutes_integer_rounding_noise_passes():
    con = make_con()
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (7, 2026, 'BOS', 4, 3.9, 5.0)")
    for g, mins in enumerate([4, 4, 4, 4]):
        con.execute("INSERT INTO silver_player_gamelogs VALUES (7, ?, ?, 5.0, '2025-26')",
                    [f"0022500{g:02d}", float(mins)])
    assert check_player_min_consistency(con) == []


def test_minutes_missing_games_still_fires():
    con = make_con()
    seed_player(con, 1, 2025, "2024-25", 10, 20, 30)
    con.execute("DELETE FROM silver_player_gamelogs WHERE Game_ID IN ('002230000','002230001')")
    assert check_player_min_consistency(con) != []


def test_integer_minute_truncation_noise_passes():
    con = make_con()
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (7, 2025, 'MEM', 3, 0.9, 0.0)")
    for g in range(3):
        con.execute("INSERT INTO silver_player_gamelogs VALUES (7, ?, 0, 0.0, '2024-25')", [f"0022400{g:03d}"])
    assert check_player_min_consistency(con) == []


def test_beyond_truncation_discrepancy_fails():
    con = make_con()
    con.execute("INSERT INTO silver_hist_player_seasons VALUES (8, 2025, 'MEM', 3, 3.0, 0.0)")
    for g in range(3):
        con.execute("INSERT INTO silver_player_gamelogs VALUES (8, ?, 0, 0.0, '2024-25')", [f"0022400{g:03d}"])
    assert check_player_min_consistency(con) != []

