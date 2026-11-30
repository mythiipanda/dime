import random
import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "seed_contracts_cap_hit",
    Path(__file__).resolve().parent.parent / "scripts" / "seed_contracts_cap_hit.py")
cap = iu.module_from_spec(spec)
spec.loader.exec_module(cap)

EX = dict(max_examples=20, deadline=None, derandomize=True)

player_ids = st.integers(min_value=1000, max_value=2000000)
teams = st.sampled_from(["LAL", "BOS", "NYK", "CHI"])
seasons = st.sampled_from(["2024-25", "2025-26", "2026-27"])
salaries = st.floats(min_value=100_000, max_value=60_000_000, allow_nan=False, allow_infinity=False)

row_strat = st.tuples(player_ids, teams, seasons, salaries)


def make_db(rows):
    db = Path(tempfile.mkdtemp(prefix="caphit-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute('CREATE TABLE silver_contracts (PLAYER_ID BIGINT, TEAM VARCHAR, SEASON_YEAR VARCHAR, SALARY DOUBLE)')
    if rows:
        con.executemany('INSERT INTO silver_contracts VALUES (?,?,?,?)', rows)
    con.close()
    return db


def group_caps(db):
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute(
        'SELECT PLAYER_ID, TEAM, SEASON_YEAR, SALARY, CAP_HIT FROM silver_contracts').fetchall()
    con.close()
    groups = {}
    for pid, team, season, sal, hit in rows:
        groups.setdefault((pid, team, season), []).append((sal, hit))
    return groups, rows


@given(st.lists(row_strat, min_size=1, max_size=30))
@settings(**EX)
def test_payroll_equals_sum_of_group_max_components(rows):
    db = make_db(rows)
    con = duckdb.connect(str(db))
    cap.apply_cap_hit(con)
    con.close()
    groups, all_rows = group_caps(db)
    for key, members in groups.items():
        salaries_in = sorted(m[0] for m in members)
        hits = sorted(m[1] for m in members)
        expected_max = max(salaries_in)
        assert sum(h for _, h in members) == expected_max, (
            f"group {key}: CAP_HIT sum {sum(h for _, h in members)} != max salary {expected_max}")
        zeros = sum(1 for h in hits if h == 0)
        assert zeros == len(members) - 1, (
            f"group {key}: {zeros} zeroed rows, expected {len(members) - 1}")
        nonzero = [h for h in hits if h != 0]
        assert nonzero == [expected_max] or (len(members) == 1 and nonzero == [salaries_in[0]])


@given(st.lists(row_strat, min_size=1, max_size=30))
@settings(**EX)
def test_rows_never_deduped_away(rows):
    db = make_db(rows)
    before = len(rows)
    con = duckdb.connect(str(db))
    cap.apply_cap_hit(con)
    con.close()
    _, all_rows = group_caps(db)
    assert len(all_rows) == before, f"row count {len(all_rows)} != original {before}"
    original_multiset = sorted((r[0], r[1], r[2], round(r[3], 6)) for r in rows)
    surviving = sorted((r[0], r[1], r[2], round(r[3], 6)) for r in all_rows)
    assert surviving == original_multiset, "salary rows altered or dropped"


@given(st.lists(row_strat, min_size=2, max_size=25), st.random_module())
@settings(**EX)
def test_totals_order_invariant_and_deterministic(rows, rnd_module):
    db1 = make_db(rows)
    shuffled = list(rows)
    random.Random(42).shuffle(shuffled)
    db2 = make_db(shuffled)
    for db in (db1, db2):
        con = duckdb.connect(str(db))
        cap.apply_cap_hit(con)
        con.close()
    g1, _ = group_caps(db1)
    g2, _ = group_caps(db2)
    assert set(g1) == set(g2)
    for key in g1:
        caps1 = sorted(round(m[1], 6) for m in g1[key])
        caps2 = sorted(round(m[1], 6) for m in g2[key])
        assert caps1 == caps2, f"group {key}: order-dependent CAP_HIT {caps1} vs {caps2}"
    con = duckdb.connect(str(db1))
    cap.apply_cap_hit(con)
    con.close()
    g1b, _ = group_caps(db1)
    for key in g1:
        caps_first = sorted(round(m[1], 6) for m in g1[key])
        caps_second = sorted(round(m[1], 6) for m in g1b[key])
        assert caps_first == caps_second, f"group {key}: rerun not idempotent"


@given(st.lists(row_strat, min_size=1, max_size=20))
@settings(**EX)
def test_team_payroll_aggregation(rows):
    db = make_db(rows)
    con = duckdb.connect(str(db))
    cap.apply_cap_hit(con)
    payroll = dict(con.execute(
        'SELECT TEAM, SUM(CAP_HIT) FROM silver_contracts GROUP BY 1').fetchall())
    con.close()
    groups = {}
    for pid, team, season, sal in rows:
        groups.setdefault((pid, team, season), []).append(sal)
    expected = {}
    for (pid, team, season), sals in groups.items():
        expected[team] = expected.get(team, 0.0) + max(sals)
    for team, total in payroll.items():
        assert abs(total - expected[team]) < 0.01, (
            f"{team}: payroll {total} != sum of group maxima {expected[team]}")
