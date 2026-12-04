import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse


def build(rows):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_boxscores (_season VARCHAR, GAME_ID VARCHAR, TEAM_ID BIGINT, "
        "PLAYER_ID BIGINT, minutes VARCHAR)")
    con.executemany("INSERT INTO silver_boxscores VALUES (?, ?, ?, ?, ?)", rows)
    con.close()
    return path


def flagged(path):
    return [p for p in refresh_warehouse.check_invariants(path, declared=[])
            if "minutes off the 240+25" in p]


def team_game(season, gid, tid, n_players, total_minutes):
    base = int(total_minutes * 60 // n_players)
    rows = []
    acc = 0
    for i in range(n_players):
        secs = base if i < n_players - 1 else int(total_minutes * 60) - acc
        acc += secs
        rows.append((season, gid, tid, 100 + i, f"{secs // 60}:{secs % 60:02d}"))
    return rows


def clean_rows(n_teams, n_games, season="2025-26"):
    rows = []
    for g in range(n_games):
        for t in range(n_teams):
            rows += team_game(season, f"g{g}", 1610612700 + t, 10, 240.0)
    return rows


@given(n_teams=st.integers(min_value=2, max_value=4), n_games=st.integers(min_value=4, max_value=8))
@settings(max_examples=5, deadline=None)
def test_clean_games_pass(n_teams, n_games):
    assert flagged(build(clean_rows(n_teams, n_games))) == []


@given(ot=st.integers(min_value=1, max_value=3))
@settings(max_examples=5, deadline=None)
def test_overtime_ladder_passes(ot):
    rows = team_game("2025-26", "g0", 1610612700, 10, 240.0 + 25 * ot)
    assert flagged(build(rows)) == []


@given(n_players_dropped=st.integers(min_value=2, max_value=4))
@settings(max_examples=5, deadline=None)
def test_mass_dropped_players_fail(n_players_dropped):
    rows = []
    for g in range(6):
        for t in range(2):
            game_rows = team_game("2025-26", f"g{g}", 1610612700 + t, 10, 240.0)
            rows += game_rows[:-n_players_dropped]
    problems = flagged(build(rows))
    assert any("dropped or" in p for p in problems)


@given(extra=st.integers(min_value=3, max_value=5))
@settings(max_examples=5, deadline=None)
def test_mass_duplicated_rows_fail(extra):
    rows = []
    for g in range(6):
        for t in range(2):
            game_rows = team_game("2025-26", f"g{g}", 1610612700 + t, 10, 240.0)
            rows += game_rows + game_rows[:extra]
    problems = flagged(build(rows))
    assert any("dropped or" in p for p in problems)


def test_single_bad_game_within_budget_passes():
    rows = clean_rows(2, 105)
    one_bad = team_game("2025-26", "gx", 1610612700, 10, 200.0)
    assert flagged(build(rows + one_bad)) == []


def test_stint_tiling_gate_exists_on_canonical():
    canonical = Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"
    if not canonical.exists():
        pytest.skip("no warehouse on this box")
    problems = refresh_warehouse.check_invariants(canonical)
    assert not [p for p in problems if "minutes off the 240+25" in p]
