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

DDL = ('CREATE TABLE silver_stints (game_id VARCHAR, home_team_id BIGINT, away_team_id BIGINT, '
       'period_out INTEGER, duration_sec DOUBLE, poss_home DOUBLE, poss_away DOUBLE)')


def make_db(rows):
    db = Path(tempfile.mkdtemp(prefix="stints-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute(DDL)
    if rows:
        con.executemany('INSERT INTO silver_stints VALUES (?,?,?,?,?,?,?)', rows)
    con.close()
    return db


def clean_game_rows(game_id, max_period, nstints=10):
    total = 2880.0 + max(0, max_period - 4) * 300.0
    per = total / nstints
    rows = []
    for i in range(nstints):
        period = 4 if i < nstints - 1 else max_period
        rows.append((game_id, 100, 200, period, per, 10.0, 10.0))
    return rows


def stints_problems(db):
    return [p for p in rw.check_invariants(db, declared=[]) if "silver_stints" in p or "poss" in p]


@given(st.integers(min_value=4, max_value=9))
@settings(**EX)
def test_tiling_passes_clean_games_any_ot(max_period):
    rows = clean_game_rows("0020000001", max_period) + clean_game_rows("0020000002", max_period)
    db = make_db(rows)
    assert not stints_problems(db), stints_problems(db)


@given(st.floats(min_value=6.0, max_value=120.0, allow_nan=False))
@settings(**EX)
def test_tiling_flags_injected_violation(bad_seconds):
    rows = []
    for g in range(1, 40):
        rows += clean_game_rows(f"00200000{g:02d}", 4)
    rows = [r for r in rows if r[0] != "0020000005"]
    rows += [(gg, 100, 200, 4, 2880.0 / 10 - bad_seconds / 10, 10.0, 10.0) for gg in ["0020000005"] for _ in range(10)]
    db = make_db(rows)
    tiling = [p for p in stints_problems(db) if "tile" in p or "duration" in p.lower()]
    assert tiling, f"tiling violation of {bad_seconds}s not flagged in: {stints_problems(db)}"


@given(st.floats(min_value=5.0, max_value=49.9, allow_nan=False))
@settings(**EX)
def test_poss_sum_lower_bound_flags_low(poss):
    rows = [(g, 100, 200, 4, 288.0, poss / 10, poss / 10) for g in ("0020000001",) for _ in range(10)]
    db = make_db(rows)
    assert any("possession sums" in p for p in stints_problems(db)), stints_problems(db)


@given(st.floats(min_value=160.1, max_value=400.0, allow_nan=False))
@settings(**EX)
def test_poss_sum_upper_bound_flags_inflated(poss):
    rows = [(g, 100, 200, 4, 288.0, poss / 10, poss / 10) for g in ("0020000001",) for _ in range(10)]
    db = make_db(rows)
    assert any("possession sums" in p for p in stints_problems(db)), stints_problems(db)


@given(st.floats(min_value=50.0, max_value=160.0, allow_nan=False))
@settings(**EX)
def test_poss_sum_passes_inside_bounds(poss):
    rows = [(g, 100, 200, 4, 288.0, poss / 10, poss / 10) for g in ("0020000001",) for _ in range(10)]
    db = make_db(rows)
    assert not any("possession sums" in p for p in stints_problems(db)), stints_problems(db)


@given(st.booleans())
@settings(**EX)
def test_null_possessions_flagged(home_null):
    rows = clean_game_rows("0020000001", 4)
    rows[0] = (rows[0][0], rows[0][1], rows[0][2], rows[0][3], rows[0][4],
               None if home_null else rows[0][5], rows[0][6] if home_null else None)
    db = make_db(rows)
    assert stints_problems(db), "null poss row not flagged"


@given(st.integers(min_value=1, max_value=8))
@settings(**EX)
def test_clean_games_never_flagged(n_games):
    rows = []
    for g in range(1, n_games + 1):
        rows += clean_game_rows(f"00200000{g:02d}", 4)
    db = make_db(rows)
    assert not stints_problems(db), stints_problems(db)


@given(st.floats(min_value=1.0, max_value=100.0, allow_nan=False))
@settings(**EX)
def test_negative_duration_flagged(neg):
    rows = clean_game_rows("0020000001", 4)
    rows[0] = (rows[0][0], rows[0][1], rows[0][2], rows[0][3], -neg, rows[0][5], rows[0][6])
    db = make_db(rows)
    assert any("negative" in p for p in stints_problems(db)), stints_problems(db)
