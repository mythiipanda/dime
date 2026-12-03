import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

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


def healthy_cap():
    rows = []
    for i in range(30):
        team = f"T{i:02d}"
        for j in range(11):
            rows.append((team, f"p{i}_{j}", 1000000.0, "Veteran", "2026-27"))
    return rows


def healthy_sal():
    rows = []
    for i in range(30):
        team = f"T{i:02d}"
        for j in range(14):
            rows.append((team, f"p{i}_{j}", 1000000.0, "2026-27"))
    return rows


def test_healthy_data_passes(tmp_path):
    wh = _fixture(tmp_path, healthy_cap(), healthy_sal())
    problems = _check(wh)
    assert not [p for p in problems if "cap_players" in p or "silver_salaries" in p]


def test_thin_team_flagged(tmp_path):
    rows = [r for r in healthy_cap() if not (r[0] == "T05" and r[1] != "p5_0")]
    rows = [r for r in rows if r[0] != "T05"] + [("T05", "p5_0", 1.0, "Veteran", "2026-27")]
    wh = _fixture(tmp_path, rows, healthy_sal())
    problems = _check(wh)
    assert any("T05 carries only 1 players" in p for p in problems)


def test_nan_strings_flagged(tmp_path):
    rows = healthy_cap()
    rows[0] = ("T00", "p0_0", 1000000.0, "nan", "2026-27")
    wh = _fixture(tmp_path, rows, healthy_sal())
    problems = _check(wh)
    assert any("literal 'nan'" in p for p in problems)


def test_duplicates_flagged(tmp_path):
    rows = healthy_cap()
    rows.append(("T00", "p0_0", 1000000.0, "Veteran", "2026-27"))
    wh = _fixture(tmp_path, rows, healthy_sal())
    problems = _check(wh)
    assert any("duplicated 2x" in p for p in problems)


def test_salary_thin_team_flagged(tmp_path):
    rows = [r for r in healthy_sal() if r[0] != "T07"] + [("T07", "solo", 1.0, "2026-27")]
    wh = _fixture(tmp_path, healthy_cap(), rows)
    problems = _check(wh)
    assert any("silver_salaries: T07 carries only 1 rows" in p for p in problems)


def test_seeder_normalizes_nan_contract_type():
    import vendor_cap
    src = (Path(__file__).resolve().parent.parent / "scripts" / "vendor_cap.py").read_text()
    assert 'in {"nan", "none", "null"}' in src
