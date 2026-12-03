import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.tools.league import cba_cap

TEAMS = ["ATL", "BOS", "CHI", "DEN"]


def build(rows, extra_tables=True):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "SALARY DOUBLE, SALARY_2025_26 DOUBLE, ROW_KIND VARCHAR, PLAYER_ID BIGINT, "
        "_season VARCHAR)")
    con.executemany("INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
    con.close()
    return path


def roster_rows(n_per_team, salary, season="2025-26"):
    rows = []
    pid = 1
    for t in TEAMS:
        for i in range(n_per_team):
            rows.append((f"p{t}{i}", t, salary, salary, "roster", pid, season))
            pid += 1
    return rows


def connect(path):
    return duckdb.connect(str(path), read_only=True)


def payrolls(con):
    out = {}
    for t in TEAMS:
        result = cba_cap._silver_salary_payroll(con, t, "2025-26", {"silver_salaries"})
        out[t] = result
    return out


@given(n=st.integers(min_value=3, max_value=8), salary=st.integers(min_value=1_000_000, max_value=20_000_000))
@settings(max_examples=8, deadline=None)
def test_batch_matches_naive_reference(n, salary):
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    path = build(roster_rows(n, salary))
    con = connect(path)
    try:
        result = payrolls(con)
        for t in TEAMS:
            total, players, dead = result[t]
            assert total == n * salary
            assert len(players) == n
    finally:
        con.close()


@given(n=st.integers(min_value=3, max_value=6), salary=st.integers(min_value=1_000_000, max_value=10_000_000))
@settings(max_examples=6, deadline=None)
def test_cache_hit_returns_identical_results(n, salary):
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    path = build(roster_rows(n, salary))
    con = connect(path)
    try:
        first = payrolls(con)
        second = payrolls(con)
        assert first == second
    finally:
        con.close()


@given(n=st.integers(min_value=3, max_value=6), dead_salary=st.integers(min_value=500_000, max_value=8_000_000))
@settings(max_examples=6, deadline=None)
def test_dead_money_rows_add_to_correct_team_only(n, dead_salary):
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    rows = roster_rows(n, 5_000_000)
    rows.append(("buyoutstar", "ATL", None, dead_salary, "dead_money", 999, "2025-26"))
    path = build(rows)
    con = connect(path)
    try:
        result = payrolls(con)
        atl_total = result["ATL"][0]
        bos_total = result["BOS"][0]
        assert atl_total - n * 5_000_000 == dead_salary
        assert bos_total == n * 5_000_000
    finally:
        con.close()


def test_cache_invalidates_on_new_warehouse_file():
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    path1 = build(roster_rows(4, 5_000_000))
    con1 = connect(path1)
    first = payrolls(con1)
    con1.close()
    path2 = build(roster_rows(4, 9_000_000))
    con2 = connect(path2)
    second = payrolls(con2)
    con2.close()
    assert first["ATL"][0] != second["ATL"][0]


def test_missing_team_returns_none_not_zero():
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    rows = [r for r in roster_rows(3, 5_000_000) if r[1] != "DEN"]
    path = build(rows)
    con = connect(path)
    try:
        result = cba_cap._silver_salary_payroll(con, "DEN", "2025-26", {"silver_salaries"})
        assert result is None
    finally:
        con.close()
