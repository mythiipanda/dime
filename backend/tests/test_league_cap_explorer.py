import pytest

from shared import store


@pytest.fixture()
def con():
    try:
        conn = store.connect(read_only=True)
    except Exception:
        pytest.skip("warehouse unreachable")
    yield conn
    conn.close()


def test_league_cap_explorer_matches_cap_sheet_payroll_oracle(con):
    from shared.tools.league.cap_sheet import cap_sheet_rows
    from shared.tools.league.league_cap_explorer import league_cap_explorer

    out = league_cap_explorer(con, "2026-27")
    assert out["ok"] is True
    assert out["team_count"] == 30
    rows = {row["team"]: row for row in out["rows"]}
    for team in ("ATL", "BOS"):
        sheet = cap_sheet_rows(con, team, "2026-27")
        assert rows[team]["payroll"] == sheet["totals"]["2026-27"]["payroll"]
        assert rows[team]["cap_room"] == sheet["lines"]["2026-27"]["cap"] - sheet["totals"]["2026-27"]["payroll"]


def test_league_cap_explorer_discloses_missing_ledgers_and_expiring_rows(con):
    from shared.tools.league.league_cap_explorer import league_cap_explorer

    out = league_cap_explorer(con, "2026-27")
    row = next(item for item in out["rows"] if item["team"] == "BOS")
    assert row["active_tpes"]["status"] == "unavailable"
    assert "no warehouse table" in row["active_tpes"]["detail"]
    assert row["exceptions"]["usage_ledger_status"] == "missing"
    assert row["expiring_contracts"]["status"] == "available"
    assert row["expiring_contracts"]["count"] == len(row["expiring_contracts"]["rows"])
    assert row["money_unit"] == "usd_dollars"
    assert row["component_status"]["status"] in {"complete", "partial"}
    assert row["exceptions"]["mechanisms"]["ntmle"]["amount"] > 0


def test_league_cap_explorer_out_of_coverage_is_absence_not_error(con):
    from shared.tools.league.league_cap_explorer import league_cap_explorer

    for season in ("2099-10", "1946-47", "garbage"):
        out = league_cap_explorer(con, season)
        assert out["ok"] is True, f"{season}: predictable absence must not surface as failure"
        assert out["rows"] == []
        coverage = out.get("coverage") or {}
        assert coverage.get("status") == "no_data"
        assert season in (coverage.get("note") or "")
        assert coverage.get("seasons"), "coverage must name the covered window"


def test_league_cap_explorer_covered_seasons_still_resolve(con):
    from shared.tools.league.league_cap_explorer import league_cap_explorer

    out = league_cap_explorer(con, "2026-27")
    assert out["ok"] is True
    assert len(out["rows"]) == 30
