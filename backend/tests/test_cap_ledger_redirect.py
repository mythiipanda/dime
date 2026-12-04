from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = (ROOT / "backend/shared/tools/league/cba_cap.py").read_text()


def test_cap_ledger_description_separates_current_and_projected_audits():
    assert "League-wide current-season payroll-tier, over-tax or over-apron audits use silver_salaries payroll plus exact silver_cap_history lines" in SRC
    assert "Projected committed-salary, free-agency-room, or over-a-projected-line audits" in SRC
    assert "named projection CAP_SEASON" in SRC
    assert "CAP_SEASON selected/reported" in SRC
    assert "per-team fanout totals produce wrong tier counts" in SRC
    assert "Never answer a league-wide payroll-tier" not in SRC


def test_cap_ledger_description_blocks_per_team_sweep():
    assert "Any all-30-teams sweep or league-wide analysis is ONE sql_exec" in SRC
    assert "never per-team calls of this tool" in SRC


def test_cap_table_description_names_the_current_season_salary_ledger_path():
    assert "Current-season payroll/cap-position scans belong here" in SRC
    assert "one sql_exec aggregating silver_salaries exact SALARY_YYYY_YY column against exact silver_cap_history lines" in SRC
    assert "projected committed-salary audits" in SRC
    assert "CAP_SEASON selected/reported" in SRC


def test_forward_fa_tool_descriptions_do_not_call_current_ledger_committed_salary():
    from shared.tools.league.fa_plan import get_fa_plan
    from shared.tools.league.free_agents import get_free_agents

    for tool in (get_free_agents, get_fa_plan):
        assert "current-season payroll/cap position" in tool.description
        assert "current committed salary" not in tool.description
