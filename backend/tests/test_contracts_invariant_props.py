import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse

CURRENT_YEAR = 2026
SALARY_CAP = 154_647_000.0


def build_warehouse(rows, cap_season_rows=None, salary_rows=None):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_contracts (PLAYER_ID BIGINT, TEAM VARCHAR, "
        "SALARY DOUBLE, CAP_HIT DOUBLE, SEASON_YEAR INTEGER, TERMINATED BOOLEAN)")
    con.executemany(
        "INSERT INTO silver_contracts VALUES (?, ?, ?, ?, ?, ?)", rows)
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "SALARY DOUBLE, ROW_KIND VARCHAR)")
    if salary_rows:
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?, ?, ?, ?)", salary_rows)
    con.execute("CREATE TABLE silver_cap_history (season INTEGER, salary_cap DOUBLE)")
    con.execute("INSERT INTO silver_cap_history VALUES (?, ?)", [CURRENT_YEAR, SALARY_CAP])
    con.execute(
        "CREATE TABLE silver_cap_room (TEAM VARCHAR, CAP_SEASON VARCHAR, COMMITTED_SALARY DOUBLE)")
    for team, committed in (cap_season_rows or []):
        con.execute("INSERT INTO silver_cap_room VALUES (?, ?, ?)",
                    [team, "2025-26", committed])
    con.close()
    return path


def roster_rows(n_teams, players_per_team, salary):
    rows = []
    pid = 1
    for t in range(n_teams):
        team = f"T{t:02d}"
        for _ in range(players_per_team):
            rows.append((pid, team, salary, salary, CURRENT_YEAR, False))
            pid += 1
    return rows


def caphit_problems(warehouse):
    return [p for p in refresh_warehouse.check_invariants(warehouse, declared=[])
            if ("silver_contracts" in p and "payroll" in p)
            or ("silver_salaries" in p and "multiple teams" in p)]


@given(n_players=st.integers(min_value=13, max_value=18),
       ratio=st.floats(min_value=0.9, max_value=1.4))
@settings(max_examples=10, deadline=None)
def test_clean_rosters_pass(n_players, ratio):
    salary = int(SALARY_CAP * ratio / n_players)
    rows = roster_rows(30, n_players, salary)
    assert caphit_problems(build_warehouse(rows)) == []


@given(scale=st.floats(min_value=0.20, max_value=0.45))
@settings(max_examples=8, deadline=None)
def test_thin_payroll_fails(scale):
    per_player = int(SALARY_CAP * scale / 15)
    rows = roster_rows(30, 15, per_player)
    problems = caphit_problems(build_warehouse(rows))
    assert any("plausible band" in p for p in problems)
    assert len(problems) == 30


@given(scale=st.floats(min_value=1.7, max_value=2.5))
@settings(max_examples=8, deadline=None)
def test_inflated_payroll_fails(scale):
    per_player = int(SALARY_CAP * scale / 15)
    rows = roster_rows(30, 15, per_player)
    problems = caphit_problems(build_warehouse(rows))
    assert any("plausible band" in p for p in problems)


@given(n_bad=st.integers(min_value=1, max_value=4))
@settings(max_examples=8, deadline=None)
def test_double_active_roster_rows_fail(n_bad):
    rows = roster_rows(30, 15, 8_000_000)
    salary_rows = []
    for i in range(n_bad):
        salary_rows.append((f"player{i}", f"T{i:02d}", 5_000_000, "roster"))
        salary_rows.append((f"player{i}", f"T{29 - i:02d}", 5_000_000, "roster"))
    problems = caphit_problems(build_warehouse(rows, salary_rows=salary_rows))
    assert any("multiple teams" in p for p in problems)


@given(n_buyouts=st.integers(min_value=1, max_value=4))
@settings(max_examples=8, deadline=None)
def test_lillard_style_buyout_passes(n_buyouts):
    rows = roster_rows(30, 15, 8_000_000)
    salary_rows = []
    for i in range(n_buyouts):
        salary_rows.append((f"star{i}", f"T{i:02d}", 13_000_000, "roster"))
        salary_rows.append((f"star{i}", f"T{29 - i:02d}", 22_000_000, "dead_money"))
    assert caphit_problems(build_warehouse(rows, salary_rows=salary_rows)) == []


@given(n_rows=st.integers(min_value=1, max_value=4))
@settings(max_examples=6, deadline=None)
def test_two_way_rows_do_not_count_as_double_active(n_rows):
    rows = roster_rows(30, 15, 8_000_000)
    salary_rows = []
    for i in range(n_rows):
        salary_rows.append((f"tw{i}", f"T{i:02d}", 500_000, "roster"))
        salary_rows.append((f"tw{i}", f"T{29 - i:02d}", 85_000, "two_way"))
    assert caphit_problems(build_warehouse(rows, salary_rows=salary_rows)) == []


@given(frac=st.floats(min_value=0.15, max_value=0.6))
@settings(max_examples=8, deadline=None)
def test_payroll_caproom_disagreement_fails(frac):
    rows = roster_rows(30, 15, 8_000_000)
    true_payroll = 15 * 8_000_000
    wrong = true_payroll * (1 + frac + 0.11)
    room_rows = [(f"T{t:02d}", wrong) for t in range(30)]
    problems = caphit_problems(build_warehouse(rows, room_rows))
    assert any("disagrees" in p for p in problems)


@given(frac=st.floats(min_value=0.0, max_value=0.09))
@settings(max_examples=8, deadline=None)
def test_payroll_caproom_within_tolerance_passes(frac):
    rows = roster_rows(30, 15, 8_000_000)
    true_payroll = 15 * 8_000_000
    committed = true_payroll * (1 + frac)
    room_rows = [(f"T{t:02d}", committed) for t in range(30)]
    assert caphit_problems(build_warehouse(rows, room_rows)) == []


def test_missing_cap_hit_column_skips_cleanly():
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_contracts (PLAYER_ID BIGINT, TEAM VARCHAR, SALARY DOUBLE)")
    con.close()
    assert caphit_problems(path) == []


KNOWN_CANONICAL_OFFENDERS = ("Kam Jones",)


def test_current_canonical_warehouse_introduces_no_new_problems():
    canonical = Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"
    if not canonical.exists():
        pytest.skip("no warehouse on this box")
    problems = caphit_problems(canonical)
    new = [p for p in problems
           if not any(k in p for k in KNOWN_CANONICAL_OFFENDERS)]
    assert new == [], new
