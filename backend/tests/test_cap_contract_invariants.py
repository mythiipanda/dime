import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

WAREHOUSE = Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"
pytestmark = pytest.mark.skipif(not WAREHOUSE.exists(),
                                reason="canonical warehouse absent")


def _load():
    import scripts.refresh_warehouse as rw
    return rw


def _scratch(tmp_path):
    target = tmp_path / "scratch.duckdb"
    shutil.copy(WAREHOUSE, target)
    return target


def test_clean_gates_pass_on_canonical(tmp_path):
    rw = _load()
    probs = rw.check_invariants(WAREHOUSE)
    assert not [p for p in probs if "identical contract rows" in p]
    assert not [p for p in probs if "dead money" in p]
    assert not [p for p in probs if "distinct values" in p]
    assert not [p for p in probs if "exception figures" in p]


def test_cross_source_gate_reports_exact_offenders_on_canonical(tmp_path):
    rw = _load()
    probs = rw.check_invariants(WAREHOUSE)
    offenders = [p for p in probs if "cross-source payroll misalignment" in p]
    assert len(offenders) == 3
    for problem in offenders:
        assert "silver_cap_players:" in problem
        assert "$" in problem


def test_exact_duplicate_gate_fires_on_seeded_corruption(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    row = con.execute(
        "SELECT * FROM silver_contracts WHERE PLAYER_ID IS NOT NULL "
        "AND _season = '2026-27' LIMIT 1").fetchone()
    cols = [r[1] for r in con.execute(
        "PRAGMA table_info(silver_contracts)").fetchall()]
    con.execute(
        f"INSERT INTO silver_contracts VALUES ({', '.join(['?'] * len(cols))})",
        list(row))
    con.close()
    probs = rw.check_invariants(scratch)
    assert any("identical contract rows" in p for p in probs), (
        f"dup gate did not fire: {[p for p in probs if 'contract' in p][:4]}")


def test_dead_money_gate_fires_on_two_team_attribution(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    cols = [r[1] for r in con.execute(
        "PRAGMA table_info(silver_contracts)").fetchall()]
    row = list(con.execute(
        "SELECT * FROM silver_contracts WHERE _season = '2026-27' "
        "LIMIT 1").fetchone())
    idx = {c: i for i, c in enumerate(cols)}
    row[idx["TERMINATED"]] = True
    row[idx["PLAYER_ID"]] = 999999001
    for team in ("BOS", "MIA"):
        victim = list(row)
        victim[idx["TEAM"]] = team
        con.execute(
            f"INSERT INTO silver_contracts VALUES "
            f"({', '.join(['?'] * len(cols))})", victim)
    con.close()
    probs = rw.check_invariants(scratch)
    assert any("dead money" in p for p in probs), (
        f"dead-money gate did not fire: {[p for p in probs if 'contract' in p][:4]}")


def test_exception_uniformity_gate_fires_on_divergent_values(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    con.execute(
        "UPDATE silver_cap_room SET NTMLE_EST = NTMLE_EST + 1000 "
        "WHERE TEAM = 'BOS'")
    con.close()
    probs = rw.check_invariants(scratch)
    assert any("distinct values" in p for p in probs), (
        f"uniformity gate did not fire: {[p for p in probs if 'cap_room' in p][:4]}")


def test_null_exception_gate_fires_on_nulling(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    con.execute("UPDATE silver_cap_room SET BAE_EST = NULL WHERE TEAM = 'ATL'")
    con.close()
    probs = rw.check_invariants(scratch)
    assert any("exception figures must be positive" in p for p in probs)
