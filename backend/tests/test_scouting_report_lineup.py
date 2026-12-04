import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools import team as team_mod

SEASON = "2024-25"
TEAM_ID = 1610612738


def _lineup_row(index, minutes, *, gid=None, name=None):
    return {
        "GROUP_ID": gid or f"1-2-3-4-{1000 + index}",
        "GROUP_NAME": name or f"unit-{index}",
        "TEAM_ID": TEAM_ID,
        "MIN": minutes,
        "PLUS_MINUS": 3.5,
    }


def _install_warehouse(monkeypatch, lineup_rows):
    lineup_calls = []

    def fake_wol(table, where, params, fetch, season, **kw):
        if table == "silver_lineups":
            lineup_calls.append(kw)
            limit = kw.get("limit", 25)
            return list(lineup_rows[:limit]), {"source": "test"}
        if table == "silver_team_games":
            return [], {"source": "test"}
        raise AssertionError(f"unexpected table {table}")

    monkeypatch.setattr(team_mod, "_warehouse_or_live", fake_wol)
    monkeypatch.setattr(team_mod, "coerce_team_id", lambda value: TEAM_ID)
    return lineup_calls


def test_scouting_report_retrieves_complete_lineup_cohort_and_selects_minutes_leader(monkeypatch):
    rows = [_lineup_row(index, 25.0) for index in range(1000)]
    rows.append(_lineup_row(
        1000, 640.0, gid="1-2-3-4-5", name="deep minutes leader"))
    lineup_calls = _install_warehouse(monkeypatch, rows)

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert lineup_calls[0].get("limit") >= 100_000
    top_lineup = out["rows"]["top_lineup"]
    assert set(top_lineup) == {"GROUP_NAME", "MIN", "PLUS_MINUS"}
    assert top_lineup["GROUP_NAME"] == "deep minutes leader"
    assert top_lineup["MIN"] == 640.0


def test_scouting_report_lineup_equal_minutes_use_group_id_tiebreak(monkeypatch):
    rows = [
        _lineup_row(0, 220.0, gid="9-8-7-6-5", name="tie high"),
        _lineup_row(1, 100.0, name="lower minutes"),
        _lineup_row(2, 220.0, gid="1-2-3-4-5", name="tie low"),
    ]
    _install_warehouse(monkeypatch, rows)

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert out["rows"]["top_lineup"]["GROUP_NAME"] == "tie low"


def test_scouting_report_lineup_missing_minutes_rank_below_numeric(monkeypatch):
    rows = [
        _lineup_row(0, None, name="missing minutes"),
        _lineup_row(1, "not numeric", name="bad minutes"),
        _lineup_row(2, float("nan"), name="nan minutes"),
        _lineup_row(3, 12.5, name="measured minutes"),
    ]
    _install_warehouse(monkeypatch, rows)

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert out["rows"]["top_lineup"]["GROUP_NAME"] == "measured minutes"
    assert out["rows"]["top_lineup"]["MIN"] == 12.5


def test_scouting_report_duplicate_advanced_first_uses_canonical_base(monkeypatch):
    gid = "1-2-3-4-5"
    base = _lineup_row(0, 220.0, gid=gid, name="canonical unit")
    base["MEASURE"] = "base"
    advanced = _lineup_row(1, 220.0, gid=gid, name="canonical unit")
    advanced.update({"MEASURE": "advanced", "PLUS_MINUS": None, "NET_RATING": 8.2})

    for rows in ([advanced, base], [base, advanced]):
        _install_warehouse(monkeypatch, rows)
        out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

        assert out["rows"]["top_lineup"]["MIN"] == 220.0
        assert out["rows"]["top_lineup"]["PLUS_MINUS"] == 3.5


def test_scouting_report_noncanonical_advanced_minutes_do_not_win(monkeypatch):
    gid = "1-2-3-4-5"
    base = _lineup_row(0, 220.0, gid=gid, name="canonical unit")
    base["MEASURE"] = "base"
    advanced = _lineup_row(1, 220.4, gid=gid, name="canonical unit")
    for row in (base, advanced):
        row.update({"GP": 30, "W": 18, "L": 12, "PTS": 500.0})
    advanced.update({"MEASURE": "advanced", "PLUS_MINUS": 7.5, "NET_RATING": 8.2})
    _install_warehouse(monkeypatch, [advanced, base])

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert out["rows"]["top_lineup"]["MIN"] == 220.0
    assert out["rows"]["top_lineup"]["PLUS_MINUS"] == 3.5


def test_scouting_report_duplicate_rows_without_group_id_use_group_name(monkeypatch):
    base = _lineup_row(0, 180.0, name="fallback canonical unit")
    base.update({"GROUP_ID": None, "MEASURE": "base"})
    advanced = _lineup_row(1, 180.5, name="fallback canonical unit")
    advanced.update({"GROUP_ID": None, "MEASURE": "advanced", "PLUS_MINUS": None})
    _install_warehouse(monkeypatch, [advanced, base])

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert out["rows"]["top_lineup"]["MIN"] == 180.0
    assert out["rows"]["top_lineup"]["PLUS_MINUS"] == 3.5


def test_scouting_report_advanced_only_lineup_cohort_still_selects_minutes_leader(monkeypatch):
    lower = _lineup_row(0, 110.0, gid="9-8-7-6-5", name="advanced lower")
    lower.update({"MEASURE": "advanced", "PLUS_MINUS": None, "NET_RATING": 2.0})
    leader = _lineup_row(1, 140.0, gid="1-2-3-4-5", name="advanced leader")
    leader.update({"MEASURE": "advanced", "PLUS_MINUS": None, "NET_RATING": 5.0})
    _install_warehouse(monkeypatch, [lower, leader])

    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": SEASON})

    assert out["rows"]["top_lineup"]["GROUP_NAME"] == "advanced leader"
    assert out["rows"]["top_lineup"]["MIN"] == 140.0
    assert out["rows"]["top_lineup"]["PLUS_MINUS"] is None
