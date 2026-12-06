import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb

import contract_overrides as co

WAREHOUSE = Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"
pytestmark = pytest.mark.skipif(not WAREHOUSE.exists(),
                                reason="canonical warehouse absent")


def _scratch(tmp_path):
    target = tmp_path / "scratch.duckdb"
    con = duckdb.connect(str(target))
    con.execute(f"ATTACH '{WAREHOUSE}' AS canon (READ_ONLY)")
    for table in ("silver_contracts", "silver_cap_players", "silver_cap_room"):
        con.execute(
            f"CREATE TABLE {table} AS SELECT * FROM canon.{table}")
    con.execute("DETACH canon")
    return target, con


def _load():
    import scripts.refresh_warehouse as rw
    return rw


def test_correction_applies_exact_value(tmp_path):
    target, con = _scratch(tmp_path)
    outcome = co.apply_overrides(con)
    results = dict((r[0], r[2]) for r in outcome["results"])
    assert results["Julian Champagnie"] == "applied"
    salary = con.execute(
        "SELECT SALARY FROM silver_contracts WHERE PLAYER_NAME = "
        "'Julian Champagnie' AND TEAM = 'SAS' AND _season = '2026-27'"
    ).fetchone()[0]
    assert salary == 13_888_889
    assert salary * 4.32 == pytest.approx(60_000_000, abs=1)
    con.close()


def test_provenance_rows_carry_citation_proof_and_upstream(tmp_path):
    target, con = _scratch(tmp_path)
    co.apply_overrides(con)
    rows = con.execute(
        "SELECT player, upstream_value, corrected_value, citation, proof, "
        "override_date, applied_status FROM silver_contract_overrides"
    ).fetchall()
    assert len(rows) == len(co.OVERRIDES)
    for player, upstream, corrected, citation, proof, date, status in rows:
        assert citation.startswith("http")
        assert proof and date
        assert upstream > 0
        if player == "Julian Champagnie":
            assert corrected == 13_888_889
            assert upstream == 15_350_000
            assert status == "applied"
        if player == "Myron Gardner":
            assert corrected is None
            assert status == "documented"
    con.close()


def test_exemption_drops_gardner_not_others_from_gate(tmp_path):
    rw = _load()
    target, con = _scratch(tmp_path)
    co.apply_overrides(con)
    con.close()
    probs = rw.check_invariants(target)
    xs = [p for p in probs if "cross-source" in p]
    assert not any("Gardner" in p for p in xs)
    assert not any("Champagnie" in p for p in xs)
    assert not any("Kam Jones" in p for p in xs), (
        "Jones documented-exempt: dual standard+two-way rows for 2026-27 make "
        "the cross-source comparison structurally inapplicable (cap sheet "
        "2150917 vs standard-row 1075459); terminated-flag data would still "
        "improve precision but the exemption records the verified dual-row state")


def test_staleness_gate_fires_when_upstream_changes(tmp_path):
    rw = _load()
    target, con = _scratch(tmp_path)
    co.apply_overrides(con)
    con.execute(
        "UPDATE silver_contracts SET SALARY = 99999999 "
        "WHERE PLAYER_NAME = 'Myron Gardner' AND TEAM = 'MIA' "
        "AND _season = '2026-27'")
    con.close()
    co2 = duckdb.connect(str(target))
    outcome = co.apply_overrides(co2)
    results = dict((r[0], r[2]) for r in outcome["results"])
    assert results["Myron Gardner"] == "stale"
    co2.close()
    probs = rw.check_invariants(target)
    assert any("stale" in p and "Gardner" in p for p in probs), (
        f"staleness not reported: {[p for p in probs if 'override' in p][:3]}")


def test_override_application_idempotent(tmp_path):
    target, con = _scratch(tmp_path)
    co.apply_overrides(con)
    outcome2 = co.apply_overrides(con)
    results = dict((r[0], r[2]) for r in outcome2["results"])
    assert results["Julian Champagnie"] == "applied"
    count = con.execute(
        "SELECT COUNT(*) FROM silver_contract_overrides").fetchone()[0]
    assert count == len(co.OVERRIDES)
    con.close()
