from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = (ROOT / "backend/analyst/runtime.ts").read_text(encoding="utf-8")
PI_EXECUTION = (ROOT / "backend/analyst/pi-execution.ts").read_text(encoding="utf-8")
ROUTING_DETAIL = (ROOT / "backend/analyst/skills/tool-routing-detail/SKILL.md").read_text(encoding="utf-8")
WAREHOUSE_GUIDE = (ROOT / "backend/analyst/skills/warehouse-guide/SKILL.md").read_text(encoding="utf-8")
VISUAL_ARTIFACTS = (ROOT / "backend/analyst/skills/visual-artifacts/SKILL.md").read_text(encoding="utf-8")


def test_runtime_separates_current_payroll_from_projected_cap_room():
    assert "current-season cap/payroll position -> get_cap_ledger / get_cap_table" in RUNTIME
    assert "salary-ledger payroll from silver_salaries against exact silver_cap_history lines" in RUNTIME
    assert "projected cap-room scans" in RUNTIME
    assert "with CAP_SEASON selected and reported as the projection season" in RUNTIME
    assert "current-season league-wide payroll/cap-position scans" in RUNTIME
    assert "exact SALARY_YYYY_YY column in silver_salaries against exact silver_cap_history lines" in RUNTIME
    assert "league-wide cap-room scans and committed-salary or over-the-tax-line audits" not in RUNTIME


def test_pi_warehouse_steer_separates_current_payroll_from_projected_cap_room():
    assert "Current-season payroll/cap position: get_cap_ledger, get_cap_table, or sql_exec over silver_salaries plus exact silver_cap_history" in PI_EXECUTION
    assert "Cap-sheet scenario/legality machinery: get_cap_scenario and get_trade_legality" in PI_EXECUTION
    assert "silver_cap_room only for projected CAP_SEASON rows" in PI_EXECUTION
    assert "direct reads select/report CAP_SEASON and frame the result as projected planning" in PI_EXECUTION
    assert "Current-season cap tools:" not in PI_EXECUTION


def test_routing_detail_scopes_cap_room_and_names_current_path():
    assert "current-season cap/payroll position -> get_cap_ledger / get_cap_table" in ROUTING_DETAIL
    assert "league-wide projected cap-room scans" in ROUTING_DETAIL
    assert "named projected CAP_SEASON" in ROUTING_DETAIL
    assert "CAP_SEASON selected and reported" in ROUTING_DETAIL
    assert "current-season payroll/cap-position scans use the salary-ledger path instead" in ROUTING_DETAIL
    assert "silver_salaries' exact SALARY_YYYY_YY column against exact silver_cap_history lines" in ROUTING_DETAIL
    assert "the 2026-27 lines are cap $164.961M, tax $200.428M, first apron $209.015M, second apron $221.686M" in ROUTING_DETAIL


def test_warehouse_guide_exposes_cap_room_projection_and_provenance_split():
    assert "`CAP_SEASON` is the semantic projection season" in WAREHOUSE_GUIDE
    assert "`_season` is derivation/input provenance" in WAREHOUSE_GUIDE
    assert "currently 2027-28" in WAREHOUSE_GUIDE
    assert "Direct reads select and report `CAP_SEASON`" in WAREHOUSE_GUIDE
    assert "Current-season payroll/cap-position truth" in WAREHOUSE_GUIDE
    assert "Team-level cap positions (use `silver_cap_room`" not in WAREHOUSE_GUIDE


def test_visual_cap_room_example_is_projection_scoped():
    assert "2027-28 projected practical space" in VISUAL_ARTIFACTS
    assert "CAP_SEASON 2027-28 · projected planning" in VISUAL_ARTIFACTS
    assert '"2026 practical space"' not in VISUAL_ARTIFACTS
