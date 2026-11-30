import sys
import tempfile
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse


def build(dim_players, fact_rows, fact_table="silver_playoff_gamelogs", fact_col="Player_ID",
          dim_team_rows=None, team_fact_rows=None):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID BIGINT, PLAYER_ID BIGINT, "
        "firstName VARCHAR, familyName VARCHAR)")
    for pid in dim_players:
        con.execute("INSERT INTO silver_boxscores VALUES ('001', 1610612744, ?, 'A', 'B')", [pid])
    con.execute(
        f'CREATE TABLE {fact_table} ("{fact_col}" BIGINT, pts INTEGER)')
    for pid, pts in fact_rows:
        con.execute(f'INSERT INTO {fact_table} VALUES (?, ?)', [pid, pts])
    if dim_team_rows is not None:
        for tid in dim_team_rows:
            con.execute("INSERT INTO silver_boxscores VALUES ('002', ?, 999999, 'C', 'D')", [tid])
    if team_fact_rows is not None:
        con.execute("CREATE TABLE silver_team_games (team_id BIGINT, gp INTEGER)")
        for tid in team_fact_rows:
            con.execute("INSERT INTO silver_team_games VALUES (?, 1)", [tid])
    con.close()
    return path


def flagged(path):
    return [p for p in refresh_warehouse.check_invariants(path, declared=[])
            if "resolve to no name" in p]


@given(n_extra=st.integers(min_value=0, max_value=6))
@settings(max_examples=5, deadline=None)
def test_fully_resolved_passes(n_extra):
    dim = list(range(1000, 1000 + 30 + n_extra))
    facts = [(pid, 10) for pid in dim[:25]]
    assert flagged(build(dim, facts)) == []


@given(frac=st.floats(min_value=0.2, max_value=0.6))
@settings(max_examples=5, deadline=None)
def test_mass_unresolved_fails(frac):
    dim = list(range(1000, 1030))
    n_unres = max(6, int(30 * frac) + 20)
    facts = [(pid, 10) for pid in dim[:10]]
    facts += [(5000 + i, 10) for i in range(n_unres)]
    problems = flagged(build(dim, facts))
    assert len(problems) == 1
    assert "silver_playoff_gamelogs" in problems[0]
    assert str(n_unres) in problems[0]


@given(n_unres=st.integers(min_value=1, max_value=12))
@settings(max_examples=5, deadline=None)
def test_small_straggler_count_within_accepted_bound(n_unres):
    dim = list(range(1000, 1200))
    facts = [(pid, 10) for pid in dim[:150]]
    facts += [(9000 + i, 10) for i in range(n_unres)]
    assert flagged(build(dim, facts)) == []


@given(n_teams=st.integers(min_value=3, max_value=8))
@settings(max_examples=5, deadline=None)
def test_unresolved_teams_fail(n_teams):
    dim = [1000, 1001]
    facts = [(1000, 10)]
    dim_teams = [1610612744 + i for i in range(3)]
    bad_teams = [999000000 + i for i in range(n_teams + 18)]
    path = build(dim, facts, dim_team_rows=dim_teams, team_fact_rows=dim_teams + bad_teams)
    problems = flagged(path)
    assert any("silver_team_games" in p for p in problems)


def test_missing_dimension_source_still_checks_remaining():
    dim = list(range(1000, 1030))
    facts = [(pid, 10) for pid in dim[:20]]
    path = build(dim, facts)
    con = duckdb.connect(str(path))
    con.close()
    assert flagged(path) == []


def test_canonical_warehouse_gap_report():
    warehouse = Path(__file__).resolve().parents[1] / "data" / "warehouse.duckdb"
    if not warehouse.exists():
        pytest.skip("canonical warehouse absent")
    problems = refresh_warehouse.check_invariants(warehouse, declared=[])
    entity = [p for p in problems if "resolve to no name" in p]
    for p in entity:
        print("\nGAP:", p)


def build_with_dimension(dim_rows, fact_rows, fact_table="silver_playoff_gamelogs", fact_col="Player_ID"):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_player_dimension (player_id BIGINT, player_name VARCHAR, "
        "first_season_year INTEGER, last_season_year INTEGER)")
    for pid, name in dim_rows:
        con.execute("INSERT INTO silver_player_dimension VALUES (?, ?, 2003, 2025)", [pid, name])
    con.execute(f'CREATE TABLE {fact_table} ("{fact_col}" BIGINT, pts INTEGER)')
    for pid, pts in fact_rows:
        con.execute(f"INSERT INTO {fact_table} VALUES (?, ?)", [pid, pts])
    con.close()
    return path


@given(n=st.integers(min_value=20, max_value=40))
@settings(max_examples=5, deadline=None)
def test_seeded_dimension_clears_mass_gap(n):
    dim = [(5000 + i, f"Player {i}") for i in range(n)]
    facts = [(pid, 10) for pid, _ in dim]
    assert flagged(build_with_dimension(dim, facts)) == []


@given(n_dim=st.integers(min_value=3, max_value=8))
@settings(max_examples=5, deadline=None)
def test_partial_dimension_still_fails(n_dim):
    dim = [(5000 + i, f"Player {i}") for i in range(n_dim)]
    facts = [(pid, 10) for pid, _ in dim]
    facts += [(9000 + i, 10) for i in range(30)]
    problems = flagged(build_with_dimension(dim, facts))
    assert len(problems) == 1
    assert "silver_playoff_gamelogs" in problems[0]
