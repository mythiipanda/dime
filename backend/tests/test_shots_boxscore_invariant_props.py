import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse


def build(shots, boxscores):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_shots (_season VARCHAR, GAME_ID VARCHAR, PLAYER_ID BIGINT, "
        "SHOT_ATTEMPTED_FLAG INTEGER, SHOT_MADE_FLAG INTEGER, SHOT_TYPE VARCHAR)")
    con.executemany("INSERT INTO silver_shots VALUES (?, ?, ?, ?, ?, ?)", shots)
    con.execute(
        "CREATE TABLE silver_boxscores (_season VARCHAR, GAME_ID VARCHAR, PLAYER_ID BIGINT, "
        "fieldGoalsAttempted INTEGER, fieldGoalsMade INTEGER, threePointersAttempted INTEGER)")
    con.executemany("INSERT INTO silver_boxscores VALUES (?, ?, ?, ?, ?, ?)", boxscores)
    con.close()
    return path


def flagged(path):
    return [p for p in refresh_warehouse.check_invariants(path, declared=[]) if "silver_shots" in p]


def fixture(n_players, fga, threes, season="2025-26"):
    shots, box = [], []
    for i in range(n_players):
        pid = 100 + i
        made3 = threes // 2
        att2 = fga - threes
        made2 = max(0, (fga - made3 * 2) // 3)
        for s in range(att2):
            shots.append((season, "001", pid, 1, 1 if s < made2 else 0, "2PT Field Goal"))
        for s in range(threes):
            shots.append((season, "001", pid, 1, 1 if s < made3 else 0, "3PT Field Goal"))
        fgm = made2 + made3
        box.append((season, "001", pid, fga, fgm, threes))
    return shots, box


@given(n_players=st.integers(min_value=8, max_value=12), fga=st.integers(min_value=8, max_value=15))
@settings(max_examples=6, deadline=None)
def test_exact_agreement_passes(n_players, fga):
    shots, box = fixture(n_players, fga, 4)
    assert flagged(build(shots, box)) == []


@given(frac_dropped=st.floats(min_value=0.05, max_value=0.4))
@settings(max_examples=6, deadline=None)
def test_mass_dropped_shots_fail(frac_dropped):
    shots, box = fixture(10, 12, 4)
    drop_every = max(1, int(1 / frac_dropped))
    kept = [s for idx, s in enumerate(shots) if idx % drop_every != 0]
    problems = flagged(build(kept, box))
    assert any("disagree" in p for p in problems)


@given(n_dupes=st.integers(min_value=40, max_value=200))
@settings(max_examples=6, deadline=None)
def test_mass_duplicated_shots_fail(n_dupes):
    shots, box = fixture(10, 12, 4)
    duped = shots + shots[:n_dupes]
    problems = flagged(build(duped, box))
    assert any("disagree" in p for p in problems)


def test_small_noise_within_budget_passes():
    shots, box = fixture(10, 12, 4)
    shots = [s for s in shots if not (s[2] == 100 and s[3] == 1)][: len(shots) - 1]
    assert flagged(build(shots, box)) == []


def test_games_without_shot_coverage_exempt():
    shots, box = fixture(10, 12, 4)
    extra_box = [("2025-26", "002", 900 + i, 10, 5, 3) for i in range(10)]
    assert flagged(build(shots, box + extra_box)) == []


def test_current_canonical_clean():
    canonical = Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"
    if not canonical.exists():
        pytest.skip("no warehouse on this box")
    mine = [p for p in refresh_warehouse.check_invariants(canonical)
            if "silver_shots" in p and "density" not in p]
    assert mine == []
