import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "backend/analyst/skills/free-agency-and-cap/SKILL.md"


def test_cap_skill_teaches_leaguewide_scan_composition():
    src = SKILL.read_text()
    assert "ONE `sql_exec` over the table matching its season semantics" in src
    assert "never 30 per-team tool calls" in src
    assert "Per-team cap tools are for single-team depth after the scan" in src
    assert "`silver_cap_room` for projected committed-salary" in src
    assert "`silver_salaries` plus exact `silver_cap_history` lines for current-season payroll/cap-position scans" in src
    assert "`get_cap_table` assembles that salary-ledger scan" in src


def test_cap_skill_scopes_cap_room_to_projection_semantics():
    src = SKILL.read_text()
    assert "semantic projection `CAP_SEASON` (currently 2027-28)" in src
    assert "`_season` is derivation/input provenance" in src
    assert "current-season payroll/cap position uses `silver_salaries` + exact `silver_cap_history`" in src
    assert "exact current-season 2026-27 row" in src
    assert "coverage ends at 2025-26" not in src
    assert "unqualified current-scan" not in src
    assert "MAX(CAP_SEASON)" not in src


def test_cap_skill_leaguewide_example_uses_warehouse_columns():
    src = SKILL.read_text()
    match = re.search(r"```sql\n(.*?)```", src, re.S)
    assert match, "free-agency-and-cap skill must include a SQL sweep example"
    query = match.group(1)
    assert "FROM silver_cap_room" in query
    assert "WHERE CAP_SEASON = '2027-28'" in query
    assert "MAX(CAP_SEASON)" not in query
    for column in (
        "TEAM",
        "CAP_SEASON",
        "COMMITTED_SALARY",
        "PROJECTED_CAP",
        "PROJECTED_TAX",
        "PROJECTED_APRON1",
        "PROJECTED_APRON2",
    ):
        assert column in query
    assert "GROUP BY CAP_SEASON, payroll_tier" in query
    assert "get_cap_ledger" not in query
