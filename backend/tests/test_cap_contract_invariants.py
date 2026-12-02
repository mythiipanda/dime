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
    con = duckdb.connect(str(target))
    con.execute(f"ATTACH '{WAREHOUSE}' AS canon (READ_ONLY)")
    for table in ("silver_contracts", "silver_cap_players", "silver_cap_room"):
        con.execute(
            f"CREATE TABLE {table} AS SELECT * FROM canon.{table}")
    con.execute("DETACH canon")
    con.close()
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
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    cp_cols = [r[1] for r in con.execute(
        "PRAGMA table_info(silver_cap_players)").fetchall()]
    ct_cols = [r[1] for r in con.execute(
        "PRAGMA table_info(silver_contracts)").fetchall()]
    cp = list(con.execute(
        "SELECT * FROM silver_cap_players WHERE salary > 0 LIMIT 1").fetchone())
    ct = list(con.execute(
        "SELECT * FROM silver_contracts WHERE SALARY > 0 LIMIT 1").fetchone())
    cp_idx = {c: i for i, c in enumerate(cp_cols)}
    ct_idx = {c: i for i, c in enumerate(ct_cols)}
    cp[cp_idx["player"]] = "Cross Source Case"
    cp[cp_idx["team"]] = "BOS"
    cp[cp_idx["salary"]] = 1_000_000
    cp[cp_idx["_season"]] = "2026-27"
    cp[cp_idx["PLAYER_KEY"]] = "crosssourcecase"
    ct[ct_idx["PLAYER_NAME"]] = "Cross Source Case"
    ct[ct_idx["PLAYER_ID"]] = 999999002
    ct[ct_idx["TEAM"]] = "BOS"
    ct[ct_idx["SALARY"]] = 2_000_000
    ct[ct_idx["TERMINATED"]] = False
    ct[ct_idx["SEASON_YEAR"]] = 2026
    ct[ct_idx["_season"]] = "2026-27"
    ct[ct_idx["CAP_HIT"]] = 2_000_000.0
    ct[ct_idx["PLAYER_KEY"]] = "crosssourcecase"
    con.execute("DELETE FROM silver_cap_players")
    con.execute("DELETE FROM silver_contracts")
    con.execute(
        f"INSERT INTO silver_cap_players VALUES ({', '.join(['?'] * len(cp_cols))})", cp)
    con.execute(
        f"INSERT INTO silver_contracts VALUES ({', '.join(['?'] * len(ct_cols))})", ct)
    con.close()
    probs = rw.check_invariants(scratch)
    offenders = [p for p in probs if "minor cross-source payroll divergence" in p]
    assert len(offenders) == 1
    for problem in offenders:
        assert "silver_cap_players:" in problem
        assert "$" in problem
        assert "Cross Source Case" in problem
    hard, warnings = rw.split_invariant_severity(probs)
    assert not any("minor cross-source payroll divergence" in p for p in hard)
    assert any("minor cross-source payroll divergence" in p for p in warnings)


def test_cross_source_gate_hard_fires_on_systemic_distortion(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    row = con.execute(
        "SELECT player, team FROM silver_cap_players "
        "WHERE salary > 20000000 LIMIT 1").fetchone()
    con.execute(
        "UPDATE silver_cap_players SET salary = 999999 "
        "WHERE player = ? AND team = ?", [row[0], row[1]])
    con.close()
    probs = rw.check_invariants(scratch)
    offenders = [p for p in probs
                 if "cross-source payroll misalignment" in p
                 and "minor" not in p]
    assert offenders, f"systemic distortion must fire hard: {probs[:4]}"
    hard, _warnings = rw.split_invariant_severity(probs)
    assert any("cross-source payroll misalignment" in p and "minor" not in p
               for p in hard)


def test_cross_source_gate_zero_offenders_on_canonical():
    rw = _load()
    probs = rw.check_invariants(WAREHOUSE)
    offenders = [p for p in probs if "cross-source payroll misalignment" in p]
    assert offenders == []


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

def test_terminated_rows_excluded_from_cross_source_gate(tmp_path):
    rw = _load()
    scratch = _scratch(tmp_path)
    con = duckdb.connect(str(scratch))
    cols = [r[1] for r in con.execute(
        "PRAGMA table_info(silver_contracts)").fetchall()]
    idx = {c: i for i, c in enumerate(cols)}
    row = list(con.execute(
        "SELECT * FROM silver_contracts WHERE _season = '2026-27' "
        "AND PLAYER_NAME = 'Kam Jones' AND TEAM = 'CHI' LIMIT 1").fetchone())
    row[idx["TERMINATED"]] = True
    con.execute("DELETE FROM silver_contracts WHERE PLAYER_NAME = 'Kam Jones' "
                "AND TEAM = 'CHI' AND _season = '2026-27'")
    con.execute(
        f"INSERT INTO silver_contracts VALUES "
        f"({', '.join(['?'] * len(cols))})", row)
    con.close()
    probs = rw.check_invariants(scratch)
    assert not any("Kam Jones" in p for p in probs), (
        f"terminated dead money still compared: "
        f"{[p for p in probs if 'cross-source' in p][:3]}")


def test_missing_cap_hit_column_is_explicit_problem(tmp_path):
    rw = _load()
    probs = rw.check_invariants(WAREHOUSE)
    missing = [p for p in probs if "CAP_HIT column missing" in p]
    if "CAP_HIT" not in {
            r[1] for r in duckdb.connect(str(WAREHOUSE), read_only=True)
            .execute("PRAGMA table_info(silver_contracts)").fetchall()}:
        assert missing, "inert silent skip — gate must report missing CAP_HIT"
        assert "contracts_cap_hit" in missing[0]
