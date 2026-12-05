import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "analyst"))

from shared.tools import get_trade_check
from shared.tools.league.cba_cap import _match_trade_player_rows


def test_two_way_player_matches_for_validation():
    rows, unknown = _match_trade_player_rows("LAL", "Chris Manon", None, "2026-27")
    assert not unknown, f"two-way player must resolve: {unknown}"
    assert rows[0]["player"] == "Chris Manon"
    assert rows[0]["salary"] == 678882


def test_trade_check_two_way_player_not_unknown():
    out = get_trade_check.invoke({
        "team_a": "DAL", "players_a": "Kyrie Irving",
        "team_b": "LAL", "players_b": "Chris Manon",
        "season": "2026-27"})
    assert out["ok"] is True
    assert out["rows"]["team_b"]["players"] == ["Chris Manon"]
    assert out["rows"]["team_b"]["out"] == 678882


def test_trade_check_two_way_legality_evaluated_not_rejected():
    out = get_trade_check.invoke({
        "team_a": "DAL", "players_a": "Kyrie Irving",
        "team_b": "LAL", "players_b": "Chris Manon",
        "season": "2026-27"})
    assert out["rows"]["legal"] is False
    assert any("too much" in issue or "apron" in issue
               for issue in out["rows"]["issues"])


def test_two_way_team_inference():
    out = get_trade_check.invoke({
        "team_a": "", "players_a": "Chris Manon",
        "team_b": "", "players_b": "Kyrie Irving",
        "season": "2026-27"})
    assert out["ok"] is True
    assert out["rows"]["team_a"]["team"] == "LAL"
    assert out["rows"]["team_b"]["team"] == "DAL"


def test_dead_money_only_player_not_offered_in_assets():
    import direct_data
    res = direct_data.product_trade_assets.invoke({"team": "LAL", "season": "2026-27"})
    names = [p["name"] for p in res["players"]]
    assert "Chris Manon" in names
    assert "Dalton Knecht" not in names


def test_dead_money_player_still_not_tradeable():
    rows, unknown = _match_trade_player_rows("LAL", "Dalton Knecht", None, "2026-27")
    assert not rows, "waived dead-money players must stay untradeable"


def test_standard_player_population_unchanged():
    rows, unknown = _match_trade_player_rows("LAL", "Austin Reaves", None, "2026-27")
    assert not unknown
    assert rows[0]["salary"] == 41240250
