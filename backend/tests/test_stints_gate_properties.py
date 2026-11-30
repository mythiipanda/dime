import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

EX = dict(max_examples=20, deadline=None, derandomize=True)

DDL = ('CREATE TABLE silver_stints (game_id VARCHAR, stint_number INTEGER, home_team_id BIGINT, away_team_id BIGINT, '
       'period_in INTEGER, clock_in_sec DOUBLE, period_out INTEGER, duration_sec DOUBLE, '
       'poss_home DOUBLE, poss_away DOUBLE, _season VARCHAR)')


def make_db(rows):
    db = Path(tempfile.mkdtemp(prefix="stints-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute(DDL)
    if rows:
        con.executemany('INSERT INTO silver_stints VALUES (?,?,?,?,?,?,?,?,?,?,?)', rows)
    con.close()
    return db


def elapsed_to_clock(elapsed):
    if elapsed < 2880.0:
        period = int(elapsed // 720.0) + 1
        return period, 720.0 - (elapsed - (period - 1) * 720.0)
    ot = int((elapsed - 2880.0) // 300.0)
    period = 5 + ot
    return period, 300.0 - (elapsed - 2880.0 - ot * 300.0)


def game_rows(game_id, max_period, cover=0.89, season="2024-25", nstints=10):
    total = (2880.0 + max(0, max_period - 4) * 300.0) * cover
    per = total / nstints
    rows = []
    for i in range(nstints):
        period_in, clock_in = elapsed_to_clock(i * per)
        end_elapsed = (i + 1) * per
        period_out, _ = elapsed_to_clock(min(end_elapsed, total) - 0.001)
        if i == nstints - 1:
            period_out = max_period
        rows.append((game_id, i + 1, 100, 200, period_in, clock_in, period_out,
                     per, 10.0, 10.0, season))
    return rows


def stints_problems(db):
    return [p for p in rw.check_invariants(db, declared=[]) if "silver_stints" in p or "poss" in p]


@given(st.floats(min_value=0.83, max_value=0.97, allow_nan=False),
       st.integers(min_value=4, max_value=9))
@settings(**EX)
def test_partial_coverage_passes_any_ot(cover, max_period):
    rows = []
    for g in range(1, 8):
        rows += game_rows(f"00200000{g:02d}", max_period, cover=cover)
    db = make_db(rows)
    tiling = [p for p in stints_problems(db)
              if "overlapping" in p or "coverage" in p or "mass stint" in p]
    assert not tiling, tiling


def test_duplicated_stint_keys_flagged():
    rows = []
    for g in range(1, 8):
        rows += game_rows(f"00200000{g:02d}", 4, cover=0.89)
    dup = game_rows("0020000099", 4, cover=0.89)
    rows += dup + [dup[0]]
    db = make_db(rows)
    assert any("multiplication" in p for p in stints_problems(db)), stints_problems(db)


def test_contiguous_ot_absorption_passes():
    rows = []
    for g in range(1, 8):
        rows += game_rows(f"00200000{g:02d}", 4, cover=0.89)
    per = 3180.0 / 10
    for i in range(10):
        pin, ckin = elapsed_to_clock(i * per)
        rows.append(("0020000098", i + 1, 100, 200, pin, ckin, 4, per, 10.0, 10.0, "2024-25"))
    db = make_db(rows)
    tiling = [p for p in stints_problems(db) if "multiplication" in p]
    assert not tiling, tiling


def test_mass_loss_flagged_at_season_level():
    rows = []
    for g in range(100, 220):
        rows += game_rows(f"0020000{g}", 4, cover=0.60)
    db = make_db(rows)
    assert any("mass stint loss" in p for p in stints_problems(db)), stints_problems(db)


def test_tail_loss_games_do_not_fire_median():
    rows = []
    for g in range(100, 220):
        cover = 0.89 if g % 20 else 0.55
        rows += game_rows(f"0020000{g}", 4, cover=cover)
    db = make_db(rows)
    tiling = [p for p in stints_problems(db) if "mass stint loss" in p]
    assert not tiling, tiling


@given(st.floats(min_value=20.0, max_value=200.0, allow_nan=False))
@settings(**EX)
def test_poss_sum_bounds_still_fire(poss):
    rows = game_rows("0020000001", 4)
    per = poss / len(rows)
    rows = [(g, sn, h, a, pi, ck, po, d, per, per, s) for g, sn, h, a, pi, ck, po, d, _ph, _pa, s in rows]
    db = make_db(rows)
    if 50.0 <= poss <= 160.0:
        assert not [x for x in stints_problems(db) if "poss" in x], stints_problems(db)
    else:
        assert any("poss" in x for x in stints_problems(db)), stints_problems(db)


def _ext_db(rows):
    db = Path(tempfile.mkdtemp(prefix="ext-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute('CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID BIGINT, '
                'PLAYER_ID BIGINT, MINUTES VARCHAR)')
    if rows:
        con.executemany('INSERT INTO silver_boxscores_ext VALUES (?,?,?,?)', rows)
    con.close()
    return db


def _full_game_rows(game_id, team_id, extra_dup=False):
    rows = []
    for pid in range(1, 6):
        rows.append((game_id, team_id, pid, "48:00"))
    if extra_dup:
        rows.append((game_id, team_id, 1, "48:00"))
    return rows


def test_ext_collision_flagged():
    rows = _full_game_rows("g1", 1, extra_dup=True) + _full_game_rows("g1", 2)
    db = _ext_db(rows)
    probs = [p for p in rw.check_invariants(db, declared=[]) if "boxscores_ext" in p]
    assert any("duplicated player-game keys" in p for p in probs), probs


def test_ext_clean_passes():
    rows = _full_game_rows("g1", 1) + _full_game_rows("g1", 2)
    db = _ext_db(rows)
    probs = [p for p in rw.check_invariants(db, declared=[]) if "boxscores_ext" in p]
    assert not probs, probs
