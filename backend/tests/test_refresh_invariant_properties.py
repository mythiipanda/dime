import sys
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

EX = dict(max_examples=25, deadline=None, derandomize=True)


def fixture(_unused, ddl_rows):
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="invfix-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for ddl, rows in ddl_rows:
        con.execute(ddl)
        if rows:
            ncols = len(rows[0])
            ph = ",".join(["?"] * ncols)
            table = ddl.split(None, 3)[2].split("(")[0].strip().strip('"')
            con.executemany(f'INSERT INTO {table} VALUES ({ph})', rows)
    con.close()
    return db


def problems_for(db):
    return rw.check_invariants(db, declared=[])


posf = st.floats(min_value=1.0, max_value=3e8, allow_nan=False, allow_infinity=False)


@given(cap=posf, tax=posf, a1=posf, a2=posf)
@settings(**EX)
def test_cap_ordering_gate_matches_ordering_truth(cap, tax, a1, a2):
    ordered = cap < tax and tax <= a1 and a1 < a2
    db = fixture(None, [(
        "CREATE TABLE silver_cap_history(salary_cap DOUBLE, luxury_tax DOUBLE, apron_1 DOUBLE, apron_2 DOUBLE)",
        [(cap, tax, a1, a2)])])
    probs = problems_for(db)
    hit = any("ordering" in p for p in probs)
    assert hit == (not ordered), probs


@given(bad=st.floats(min_value=-1e5, max_value=-0.01, allow_nan=False))
@settings(**EX)
def test_negative_contract_salary_always_flagged(bad):
    db = fixture(None, [(
        "CREATE TABLE silver_contracts(SALARY DOUBLE)",
        [(bad,), (100.0,)])])
    assert any("negative SALARY" in p for p in problems_for(db))


@given(good=st.floats(min_value=0.0, max_value=1e8, allow_nan=False))
@settings(**EX)
def test_nonnegative_contract_salary_never_flagged(good):
    db = fixture(None, [(
        "CREATE TABLE silver_contracts(SALARY DOUBLE)",
        [(good,), (0.0,)])])
    assert not any("negative SALARY" in p for p in problems_for(db))


def stint_rows(n, poss_home, poss_away, dur):
    return [(f"00224000{i:02d}", 1, 2, poss_home, poss_away, dur) for i in range(n)]


STINTS_DDL = ("CREATE TABLE silver_stints(game_id VARCHAR, home_team_id INTEGER, "
              "away_team_id INTEGER, poss_home DOUBLE, poss_away DOUBLE, duration_sec DOUBLE)")


@given(poss=st.floats(min_value=0.0, max_value=300.0, allow_nan=False))
@settings(**EX)
def test_poss_sum_gate_matches_range_truth(poss):
    rows = stint_rows(1, poss, poss, 100.0)
    db = fixture(None, [(STINTS_DDL, rows)])
    in_range = rw.POSS_SUM_MIN <= poss <= rw.POSS_SUM_MAX
    probs = problems_for(db)
    hit = any("possession sums" in p for p in probs)
    assert hit == (not in_range), probs


@given(dur=st.floats(min_value=-500.0, max_value=500.0, allow_nan=False))
@settings(**EX)
def test_negative_duration_gate_matches_sign_truth(dur):
    rows = stint_rows(1, 100.0, 100.0, dur)
    db = fixture(None, [(STINTS_DDL, rows)])
    probs = problems_for(db)
    hit = any("negative duration_sec" in p for p in probs)
    assert hit == (dur < 0), probs


@given(null_home=st.booleans())
@settings(**EX)
def test_required_column_nulls_always_flagged(null_home):
    rows = [("g1", 1, 2, None if null_home else 100.0, None if not null_home else 100.0, 60.0)]
    db = fixture(None, [(STINTS_DDL, rows)])
    probs = problems_for(db)
    hit = any("NULL poss_home" in p or "NULL poss_away" in p for p in probs)
    assert hit, probs


@given(season=st.from_regex(r"^[0-9]{4}-[0-9]{2}$", fullmatch=True) | st.text(min_size=1, max_size=12))
@settings(**EX)
def test_season_format_gate_matches_regex_truth(season):
    db = fixture(None, [(
        "CREATE TABLE silver_player_gamelogs(_season VARCHAR)",
        [(season,)])])
    import re
    valid = bool(re.fullmatch(r"[0-9]{4}-[0-9]{2}", season))
    probs = problems_for(db)
    hit = any("YYYY-YY" in p for p in probs)
    assert hit == (not valid), (season, probs)


@given(gid=st.text(min_size=1, max_size=16, alphabet="0123456789"))
@settings(**EX)
def test_game_id_length_gate_matches_length_truth(gid):
    db = fixture(None, [(
        'CREATE TABLE silver_team_games("Game_ID" VARCHAR, "Team_ID" INTEGER)',
        [(gid, 1)])])
    probs = problems_for(db)
    hit = any("10-character" in p for p in probs)
    assert hit == (len(gid) != 10), (gid, probs)


@given(dense_rpg=st.integers(min_value=20, max_value=40),
       thin_rpg=st.integers(min_value=1, max_value=60))
@settings(max_examples=15, deadline=None, derandomize=True)
def test_density_gate_matches_ratio_truth(dense_rpg, thin_rpg):
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="invfix-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores(_season VARCHAR, GAME_ID VARCHAR, PLAYER_ID INTEGER)")
    con.execute(
        "INSERT INTO silver_boxscores "
        "SELECT '2023-24', 'd' || lpad(g::VARCHAR, 4, '0'), p "
        "FROM range(0, 210) t1(g), range(0, ?) t2(p)", [dense_rpg])
    con.execute(
        "INSERT INTO silver_boxscores "
        "SELECT '2024-25', 't' || lpad(g::VARCHAR, 4, '0'), p "
        "FROM range(0, 25) t1(g), range(0, ?) t2(p)", [thin_rpg])
    con.close()
    probs = problems_for(db)
    hit = any("density" in p for p in probs)
    expected = thin_rpg < rw.DENSITY_MIN_RATIO * dense_rpg
    assert hit == expected, (dense_rpg, thin_rpg, probs)


@given(n_rows=st.integers(min_value=1, max_value=130))
@settings(**EX)
def test_gp_bound_gate_matches_count_truth(n_rows):
    rows = [(f"0022400{i:03d}", 1610612747) for i in range(n_rows)]
    db = fixture(None, [(
        'CREATE TABLE silver_team_games("Game_ID" VARCHAR, "Team_ID" INTEGER, _season VARCHAR)',
        [(g, t, "2024-25") for g, t in rows])])
    probs = problems_for(db)
    hit = any("game bound" in p or "count inflation" in p for p in probs)
    assert hit == (n_rows > 110), (n_rows, probs)


season_label = st.integers(min_value=2013, max_value=2027).map(
    lambda y: f"{y}-{str((y + 1) % 100).zfill(2)}")


@given(parent_seasons=st.lists(season_label, min_size=1, max_size=4, unique=True),
       child_seasons=st.lists(season_label, max_size=4, unique=True))
@settings(**EX)
def test_season_parity_fires_exactly_when_child_lags_parent(parent_seasons, child_seasons):
    db = fixture(None, [
        ("CREATE TABLE silver_hist_possessions(_season VARCHAR, x INT)",
         [(s, 1) for s in parent_seasons]),
        ("CREATE TABLE silver_stints(_season VARCHAR, y INT)",
         [(s, 1) for s in child_seasons])])
    probs = problems_for(db)
    hit = any("silver_stints" in p and "lags" in p for p in probs)
    parent_max = max(parent_seasons)
    child_max = max(child_seasons) if child_seasons else None
    expected = child_max is None or child_max < parent_max
    assert hit == expected, (parent_seasons, child_seasons, probs)


@given(season=season_label)
@settings(**EX)
def test_season_parity_silent_when_child_matches_parent(season):
    db = fixture(None, [
        ("CREATE TABLE silver_hist_possessions(_season VARCHAR, x INT)", [(season, 1)]),
        ("CREATE TABLE silver_stints(_season VARCHAR, y INT)", [(season, 1)]),
        ("CREATE TABLE silver_wowy_derived(_season VARCHAR, z INT)", [(season, 1)])])
    assert not any("lags" in p for p in problems_for(db))


@given(season=season_label)
@settings(**EX)
def test_season_parity_hard_severity_not_warn(season):
    probs = [f"silver_stints: latest season 2020-21 lags silver_hist_possessions at {season}"]
    hard, warnings = rw.split_invariant_severity(probs)
    assert len(hard) == 1
    assert not warnings


def test_season_parity_skips_missing_tables_without_firing():
    db = fixture(None, [
        ("CREATE TABLE silver_hist_possessions(_season VARCHAR, x INT)", [("2026-27", 1)])])
    assert not any("lags" in p for p in problems_for(db))


def test_season_parity_chain_covers_all_declared_pairs():
    db = fixture(None, [
        ("CREATE TABLE silver_stints(_season VARCHAR, y INT)", [("2025-26", 1)]),
        ("CREATE TABLE silver_wowy_derived(_season VARCHAR, z INT)", [("2020-21", 1)])])
    probs = problems_for(db)
    assert any("silver_wowy_derived" in p and "lags" in p for p in probs)
