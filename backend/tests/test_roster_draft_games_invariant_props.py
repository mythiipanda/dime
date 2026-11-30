import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse

KEYS = ("hist_draft", "cap_players", "team_games")


def build(draft_rows, roster_rows, game_counts):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_draft (DRAFT_YEAR INTEGER, OVERALL_PICK INTEGER, PLAYER_NAME VARCHAR)")
    con.executemany("INSERT INTO silver_hist_draft VALUES (?, ?, ?)", draft_rows)
    con.execute("CREATE TABLE silver_cap_players (_season VARCHAR, team VARCHAR, player VARCHAR)")
    con.executemany("INSERT INTO silver_cap_players VALUES (?, ?, ?)", roster_rows)
    con.execute('CREATE TABLE silver_team_games (_season VARCHAR, "Team_ID" VARCHAR, "Game_ID" VARCHAR)')
    rows = []
    for season, team, count in game_counts:
        for i in range(count):
            rows.append((season, team, f"00225000{i:02d}"[-10:]))
    con.executemany('INSERT INTO silver_team_games VALUES (?, ?, ?)', rows)
    con.close()
    return path


def flagged(path):
    return [p for p in refresh_warehouse.check_invariants(path)
            if any(k in p for k in KEYS)]


def clean_draft(year, n_picks):
    return [(year, i + 1, f"P{year}-{i}") for i in range(n_picks)]


def clean_roster(season="2026-27", n_teams=30, per_team=10):
    return [(season, f"T{t:02d}", f"pl{t}-{i}") for t in range(n_teams) for i in range(per_team)]


def clean_games(season="2025-26", n_teams=30, count=82):
    return [(season, f"T{t:02d}", count) for t in range(n_teams)]


@given(n_picks=st.integers(min_value=55, max_value=60))
@settings(max_examples=6, deadline=None)
def test_clean_state_passes(n_picks):
    path = build(clean_draft(2025, n_picks), clean_roster(), clean_games())
    assert flagged(path) == []


@given(pick=st.integers(min_value=1, max_value=58))
@settings(max_examples=8, deadline=None)
def test_duplicate_pick_fails(pick):
    rows = clean_draft(2025, 58)
    rows.append((2025, pick, "impostor"))
    problems = flagged(build(rows, clean_roster(), clean_games()))
    assert any("duplication" in p for p in problems)


@given(drop=st.integers(min_value=2, max_value=57))
@settings(max_examples=8, deadline=None)
def test_missing_pick_breaks_contiguity(drop):
    rows = [(2025, i + 1, f"p{i}") for i in range(58) if i + 1 != drop]
    problems = flagged(build(rows, clean_roster(), clean_games()))
    assert any("non-contiguous" in p for p in problems)


@given(n_bad=st.integers(min_value=1, max_value=3))
@settings(max_examples=6, deadline=None)
def test_roster_player_two_teams_fails(n_bad):
    rows = clean_roster()
    for i in range(n_bad):
        rows.append(("2026-27", f"T{i + 1:02d}", f"pl0-{i}"))
    problems = flagged(build(clean_draft(2025, 58), rows, clean_games()))
    assert any("multiple teams" in p for p in problems)


@given(n_missing=st.integers(min_value=1, max_value=5))
@settings(max_examples=6, deadline=None)
def test_missing_teams_fail(n_missing):
    rows = clean_roster(n_teams=30 - n_missing)
    problems = flagged(build(clean_draft(2025, 58), rows, clean_games()))
    assert any("instead of 30" in p for p in problems)


@given(extra=st.integers(min_value=4, max_value=12))
@settings(max_examples=6, deadline=None)
def test_inflated_game_count_fails(extra):
    games = clean_games()
    games[0] = ("2025-26", "T00", 82 + extra + 1)
    problems = flagged(build(clean_draft(2025, 58), clean_roster(), games))
    assert any("inflation" in p or "schedule bound" in p for p in problems)


@given(short=st.integers(min_value=6, max_value=30))
@settings(max_examples=6, deadline=None)
def test_thin_team_games_fail(short):
    games = clean_games()
    games[0] = ("2025-26", "T00", 82 - short)
    problems = flagged(build(clean_draft(2025, 58), clean_roster(), games))
    assert any("rows lost" in p for p in problems)


def test_in_progress_season_exempt_from_thin_check():
    games = clean_games() + [("2026-27", f"T{t:02d}", 17 + (t % 3)) for t in range(30)]
    assert flagged(build(clean_draft(2025, 58), clean_roster(), games)) == []


def test_current_canonical_clean():
    canonical = Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"
    if not canonical.exists():
        pytest.skip("no warehouse on this box")
    assert flagged(canonical) == []
