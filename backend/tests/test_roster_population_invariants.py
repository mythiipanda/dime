from pathlib import Path

import duckdb


def _check(wh):
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        "rw", str(Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py"))
    rw = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rw)
    return rw.check_invariants(wh)


def _fixture(tmp_path, cap_rows, sal_rows):
    path = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_cap_players (team VARCHAR, player VARCHAR, salary DOUBLE, contract_type VARCHAR, _season VARCHAR)")
    for r in cap_rows:
        con.execute("INSERT INTO silver_cap_players VALUES (?, ?, ?, ?, ?)", r)
    con.execute("CREATE TABLE silver_salaries (TEAM VARCHAR, PLAYER_NAME VARCHAR, SALARY DOUBLE, _season VARCHAR)")
    for r in sal_rows:
        con.execute("INSERT INTO silver_salaries VALUES (?, ?, ?, ?)", r)
    con.close()
    return path


def _healthy(cap_per_team=11, sal_per_team=14, drop_team=None, drop_to=None):
    cap_rows, sal_rows = [], []
    for i in range(30):
        team = f"T{i:02d}"
        cap_n = cap_per_team
        sal_n = sal_per_team
        if team == drop_team:
            sal_n = drop_to
        for j in range(cap_n):
            cap_rows.append((team, f"p{i}_{j}", 1000000.0, "Veteran", "2026-27"))
        for j in range(sal_n):
            sal_rows.append((team, f"p{i}_{j}", 1000000.0, "2026-27"))
    return cap_rows, sal_rows


def test_balanced_population_passes(tmp_path):
    cap_rows, sal_rows = _healthy()
    wh = _fixture(tmp_path, cap_rows, sal_rows)
    problems = _check(wh)
    assert not [p for p in problems if "population coverage hole" in p]


def test_salaries_subset_against_cap_reference_flagged(tmp_path):
    cap_rows, sal_rows = _healthy(drop_team="T05", drop_to=6)
    wh = _fixture(tmp_path, cap_rows, sal_rows)
    problems = _check(wh)
    hits = [p for p in problems if "population coverage hole" in p and "T05" in p]
    assert hits, "a 6-of-11 salaries subset against the cap reference must be flagged"
    assert "team-total payroll" in hits[0]
    assert "6 distinct players against 11" in hits[0]


def test_small_divergence_within_tolerance_not_flagged(tmp_path):
    cap_rows, sal_rows = _healthy(drop_team="T05", drop_to=9)
    wh = _fixture(tmp_path, cap_rows, sal_rows)
    problems = _check(wh)
    assert not [p for p in problems if "population coverage hole" in p and "T05" in p], (
        "a 9-vs-11 divergence is within the dead-money/two-way noise band")


def test_mutation_proof_worse_subset_still_flagged(tmp_path):
    for drop_to in (1, 4, 7):
        cap_rows, sal_rows = _healthy(drop_team="T07", drop_to=drop_to)
        sub = tmp_path / f"m{drop_to}"
        sub.mkdir()
        wh = _fixture(sub, cap_rows, sal_rows)
        problems = _check(wh)
        assert any("population coverage hole" in p and "T07" in p for p in problems), (
            f"drop_to={drop_to} must trip the coverage invariant")
