import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import derived_stat_invariants as dsi


@pytest.fixture()
def con():
    c = duckdb.connect(":memory:")
    c.execute("create table silver_player_gamelogs (Player_ID int, _season varchar, MIN double, FGM double, FGA double, FG3M double, FTA double, TOV double, PTS double)")
    c.execute("create table silver_advanced (PLAYER_ID int, _season varchar, TS_PCT double, EFG_PCT double, USG_PCT double)")
    c.execute("create table silver_player_season (PLAYER_ID int, _season varchar, PPG double, MPG double)")
    yield c
    c.close()


def _fill(con, pid, season, games, fga, fgm, fg3m, fta, ftm, tov, minutes):
    pts = (fgm - fg3m) * 2 + fg3m * 3 + ftm
    for _ in range(games):
        con.execute(
            "insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [pid, season, minutes, fgm, fga, fg3m, fta, tov, pts * 1.0 / games if games > 1 else pts],
        )
    return pts


def test_clean_data_produces_zero_violations(con):
    pid, season, games = 1, "2025-26", 15
    fga, fgm, fg3m, fta, ftm, tov, mins = 12.0, 5.0, 2.0, 4.0, 3.0, 2.0, 30.0
    for _ in range(games):
        pts = (fgm - fg3m) * 2 + fg3m * 3 + ftm
        con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [pid, season, mins, fgm, fga, fg3m, fta, tov, pts])
    tot_pts = pts * games
    ts = tot_pts / (2 * (fga * games + 0.44 * fta * games))
    efg = (fgm + 0.5 * fg3m) / fga
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [pid, season, ts, efg, 0.25])
    con.execute("insert into silver_player_season values (?, ?, ?, ?)", [pid, season, pts, mins])
    bad_ts, n_ts = dsi.check_ts_pct(con)
    assert n_ts == 1 and bad_ts == []
    bad_efg, n_efg = dsi.check_efg_pct(con)
    assert n_efg == 1 and bad_efg == []
    bad_ppg, n_ppg = dsi.check_per_game_rates(con)
    assert n_ppg == 1 and bad_ppg == []


def test_ts_violation_detected(con):
    pid = 2
    for _ in range(15):
        con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [pid, "2025-26", 30.0, 5.0, 12.0, 2.0, 4.0, 2.0, 15.0])
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [pid, "2025-26", 0.99, 0.5, 0.2])
    con.execute("insert into silver_player_season values (?, ?, ?, ?)", [pid, "2025-26", 15.0, 30.0])
    bad, n = dsi.check_ts_pct(con)
    assert len(bad) == 1 and n == 1


def test_ts_nan_rows_skipped_not_flagged(con):
    pid = 3
    for _ in range(15):
        con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [pid, "2025-26", 30.0, 5.0, 12.0, 2.0, 4.0, 2.0, 15.0])
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [pid, "2025-26", None, 0.5, 0.2])
    con.execute("insert into silver_player_season values (?, ?, ?, ?)", [pid, "2025-26", 15.0, 30.0])
    bad, n = dsi.check_ts_pct(con)
    assert bad == []


def test_small_sample_players_excluded(con):
    pid = 4
    for _ in range(2):
        con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [pid, "2025-26", 10.0, 1.0, 2.0, 0.0, 1.0, 0.0, 2.0])
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [pid, "2025-26", 0.99, 0.99, 0.9])
    bad_ts, n_ts = dsi.check_ts_pct(con)
    assert n_ts == 0


def test_usage_within_tolerance_on_clean_data(con):
    for pid in (10, 11):
        for _ in range(15):
            con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [pid, "2025-26", 30.0, 5.0, 12.0, 2.0, 4.0, 2.0, 15.0])
    mins = 30.0 * 15
    uses = 12.0 * 15 + 0.44 * 4.0 * 15 + 2.0 * 15
    team_mins = mins * 2
    team_uses = uses * 2
    usg = 100.0 * uses * (team_mins / 5.0) / (mins * team_uses)
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [10, "2025-26", 0.5, 0.5, usg / 100.0])
    con.execute("insert into silver_advanced values (?, ?, ?, ?, ?)", [11, "2025-26", 0.5, 0.5, 0.1])
    bad, n = dsi.check_usage_pct(con)
    assert n == 2
    assert len(bad) == 1
    assert bad[0][0] == 11


def test_minutes_resolution_counts_fractional(con):
    con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [1, "2025-26", 30.5, 5.0, 12.0, 2.0, 4.0, 2.0, 15.0])
    con.execute("insert into silver_player_gamelogs values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [1, "2025-26", 31.0, 5.0, 12.0, 2.0, 4.0, 2.0, 15.0])
    total, fractional = dsi.check_minutes_resolution(con)
    assert total == 2 and fractional == 1


def test_determinism(con):
    total1, frac1 = dsi.check_minutes_resolution(con)
    total2, frac2 = dsi.check_minutes_resolution(con)
    assert (total1, frac1) == (total2, frac2)


def test_parse_minutes_keeps_seconds():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import seed_bbref_gamelogs as seed
    assert abs(seed.parse_minutes("31:24") - 31.4) < 0.001
    assert abs(seed.parse_minutes("5:00") - 5.0) < 0.001
    assert abs(seed.parse_minutes("42:59") - (42 + 59 / 60.0)) < 0.001
    assert seed.parse_minutes("") is None
    assert seed.parse_minutes("abc") is None
