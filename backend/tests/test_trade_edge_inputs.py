import asyncio
import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def _seed(monkeypatch, tmp_path, salaries):
    from shared import store

    path = tmp_path / "edge.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY_2026_27 INTEGER, _season VARCHAR, _fetched_at VARCHAR)")
        for name, team, salary in salaries:
            con.execute(
                "INSERT INTO silver_salaries VALUES (?, ?, ?, '2026-27', '2026-10-01')",
                [name, team, salary])
        con.execute(
            "CREATE TABLE silver_cap_room (CAP_SEASON VARCHAR, PROJECTED_CAP BIGINT, "
            "PROJECTED_TAX BIGINT, PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT)")
        con.execute(
            "INSERT INTO silver_cap_room VALUES "
            "('2026-27', 164961000, 200428000, 209015000, 221686000)")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _roster(team, base_salary, stars):
    rows = [(name, team, salary) for name, salary in stars]
    filler = base_salary - sum(salary for _, salary in stars)
    per = filler // 10
    return rows + [(f"{team} Filler {i}", team, per) for i in range(10)]


def _balanced_seed(monkeypatch, tmp_path, alpha=30_000_000, beta=30_000_000):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", alpha)])
          + _roster("MIA", 150_000_000, [("Beta Two", beta)]))


def _balanced_legs():
    return ('[{"from":"BOS","to":"MIA","players":"Alpha One"},'
            '{"from":"MIA","to":"BOS","players":"Beta Two"}]')


def test_cash_limits_are_season_keyed_from_article_vii_cap():
    from shared.tools.league.trade_legality import _trade_cash_limit

    assert _trade_cash_limit(2023) == 7_005_000
    assert _trade_cash_limit(2024) == 7_240_000
    assert _trade_cash_limit(2025) == 7_964_000
    assert _trade_cash_limit(2026) == 8_495_000


def test_cash_receive_limit_uses_declared_league_year_ledger():
    from shared.tools.league.trade_legality import _evaluate_team

    lines = {"cap": 164_961_000, "tax": 200_428_000,
             "apron1": 209_015_000, "apron2": 221_686_000}
    side = {"pay_before": 150_000_000, "out_total": 30_000_000,
            "out_names": ["Alpha One"],
            "out_rows": [{"player": "Alpha One", "salary": 30_000_000}],
            "in_total": 0, "in_names": [], "in_rows": []}
    moves = [{"from": "BOS", "to": "MIA", "players": ["Alpha One"], "picks": []}]
    cash = [{"from": "MIA", "to": "BOS", "amount": 4_000_000}]
    ledger = {"BOS": {"sent": 0, "received": 4_500_000}}
    _row, issues = _evaluate_team(
        "BOS", side, moves, cash, [], None, None, 0, 2026, lines,
        "2026-27", None, cash_ledger=ledger)
    assert any("receives" in issue and "8,495,000" in issue for issue in issues)


def test_nested_unknown_keys_reject_instead_of_silently_dropping():
    from shared.tools.league.trade_legality import _parse_cash, _parse_moves

    moves, move_err = _parse_moves([
        {"from": "BOS", "to": "MIA", "players": "Alpha One", "kicker": 3_000_000}])
    assert moves == []
    assert "unknown key" in move_err
    cash, cash_err = _parse_cash([
        {"from": "BOS", "to": "MIA", "amount": 1, "memo": "typo"}], {"BOS", "MIA"})
    assert cash == []
    assert "unknown key" in cash_err


def test_runtime_rejects_unknown_top_level_tool_keys():
    from analyst.tools.common import _execute_tool_bounded
    from langchain_core.tools import StructuredTool

    def probe(season: str = "") -> dict:
        return {"tool": "probe", "ok": True, "season": season}

    tool = StructuredTool.from_function(probe, name="probe", description="Probe tool")
    result = asyncio.run(_execute_tool_bounded(
        {"probe": tool}, "probe", {"season": "2026-27", "kicker": True}))
    assert result["ok"] is False
    assert result["reason"] == "unknown_input_keys"
    assert "kicker" in result["error"]


def test_trade_kicker_amount_counts_as_receiving_team_incoming_salary(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Kicker One", 20_000_000)])
          + _roster("MIA", 180_000_000, [("Matcher Two", 13_000_000)]))
    legs = ('[{"from":"BOS","to":"MIA","players":"Kicker One"},'
            '{"from":"MIA","to":"BOS","players":"Matcher Two"}]')
    terms = '[{"player":"Kicker One","trade_kicker_amount":3000000}]'
    out = get_trade_legality.invoke({
        "legs": legs, "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-15"})
    assert out["ok"] is True
    mia = next(row for row in out["rows"] if row["team"] == "MIA")
    assert mia["incoming"] == 23_000_000
    assert mia["allowed_incoming"] == 22_096_000
    assert out["legal"] is False
    assert any("takes back too much" in issue for issue in out["issues"])


def test_free_agent_signing_cannot_move_before_later_dec15_or_three_months(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _balanced_seed(monkeypatch, tmp_path)
    terms = '[{"player":"Alpha One","signed_as_free_agent":true,"signed_date":"2026-07-15"}]'
    early = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2026-12-14"})
    assert early["ok"] is True
    assert early["legal"] is False
    assert any("December 15" in issue or "three months" in issue for issue in early["issues"])
    eligible = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2026-12-15"})
    assert eligible["ok"] is True
    assert eligible["legal"] is True, eligible["issues"]


def test_exception_acquired_player_cannot_aggregate_until_two_month_anniversary(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 8_000_000), ("Alpha Two", 8_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 20_000_000)]))
    legs = ('[{"from":"BOS","to":"MIA","players":"Alpha One, Alpha Two"},'
            '{"from":"MIA","to":"BOS","players":"Beta Two"}]')
    terms = '[{"player":"Alpha One","acquired_via_exception":true,"acquired_date":"2026-11-20"}]'
    early = get_trade_legality.invoke({
        "legs": legs, "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-19"})
    assert early["ok"] is True
    assert early["legal"] is False
    assert any("two-month" in issue or "2 month" in issue or "two months" in issue
               for issue in early["issues"])
    eligible = get_trade_legality.invoke({
        "legs": legs, "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-20"})
    assert eligible["ok"] is True
    assert eligible["legal"] is True, eligible["issues"]


def test_multi_player_outgoing_does_not_create_one_netted_tpe(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 200_000_000, [("Alpha One", 20_000_000), ("Alpha Two", 15_000_000)])
          + _roster("MIA", 130_000_000, [("Beta Two", 20_000_000)]))
    legs = ('[{"from":"BOS","to":"MIA","players":"Alpha One, Alpha Two"},'
            '{"from":"MIA","to":"BOS","players":"Beta Two"}]')
    out = get_trade_legality.invoke({"legs": legs, "season": "2026-27"})
    assert out["ok"] is True
    bos = next(row for row in out["rows"] if row["team"] == "BOS")
    assert bos["tpe_creation"] is None


def test_public_trade_legality_wrapper_exposes_and_forwards_edge_inputs(monkeypatch):
    import shared.tools.league as league_tools
    from analyst.tools.cba import register
    from analyst.tools.common import _execute_tool_bounded

    captured = []

    class CaptureTool:
        description = "capture"

        def invoke(self, args):
            captured.append(args)
            return {"tool": "get_trade_legality", "ok": True, "rows": [], "columns": []}

    monkeypatch.setattr(league_tools, "get_trade_legality", CaptureTool())
    tool = register()["get_trade_legality"]
    assert {"player_trade_terms", "cash_ledger"}.issubset(tool.args_schema.model_fields)
    result = asyncio.run(_execute_tool_bounded(
        {"get_trade_legality": tool}, "get_trade_legality", {
            "legs": "[]",
            "player_trade_terms": "terms-json",
            "cash_ledger": "ledger-json",
        }))
    assert result["ok"] is True
    assert captured[0]["player_trade_terms"] == "terms-json"
    assert captured[0]["cash_ledger"] == "ledger-json"


def test_jan15_stricter_variant_for_new_team_signing(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 16_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 16_000_000)]))
    terms = ('[{"player":"Alpha One","signed_as_free_agent":true,'
             '"signed_date":"2026-07-15","signed_with_prior_team":false}]')
    dec16 = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2026-12-16"})
    assert dec16["ok"] is True
    assert dec16["legal"] is False
    assert any("January 15" in issue for issue in dec16["issues"])
    jan15 = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-15"})
    assert jan15["legal"] is True, jan15["issues"]


def test_raise_over_20_percent_triggers_jan15_and_prior_team_resign_stays_dec15(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 16_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 16_000_000)]))
    raise_terms = ('[{"player":"Alpha One","signed_as_free_agent":true,'
                   '"signed_date":"2026-07-01","signed_with_prior_team":true,'
                   '"raise_over_20_percent":true}]')
    dec20 = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": raise_terms,
        "season": "2026-27", "evaluation_date": "2026-12-20"})
    assert dec20["legal"] is False
    assert any("January 15" in issue for issue in dec20["issues"])
    resign_terms = ('[{"player":"Alpha One","signed_as_free_agent":true,'
                    '"signed_date":"2026-07-01","signed_with_prior_team":true,'
                    '"raise_over_20_percent":false}]')
    dec16 = get_trade_legality.invoke({
        "legs": _balanced_legs(), "player_trade_terms": resign_terms,
        "season": "2026-27", "evaluation_date": "2026-12-16"})
    assert dec16["legal"] is True, dec16["issues"]


def test_trade_deadline_proviso_waives_two_month_aggregation(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 8_000_000), ("Alpha Two", 8_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 20_000_000)]))
    legs = ('[{"from":"BOS","to":"MIA","players":"Alpha One, Alpha Two"},'
            '{"from":"MIA","to":"BOS","players":"Beta Two"}]')
    terms = '[{"player":"Alpha One","acquired_via_exception":true,"acquired_date":"2026-11-20"}]'
    plain = get_trade_legality.invoke({
        "legs": legs, "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-19"})
    assert plain["legal"] is False
    deadline = get_trade_legality.invoke({
        "legs": legs, "player_trade_terms": terms,
        "season": "2026-27", "evaluation_date": "2027-01-19",
        "trade_deadline_date": "2027-01-19"})
    assert deadline["ok"] is True
    assert not any("two-month" in issue for issue in deadline["issues"])


def test_trade_deadline_date_validation_rejects_garbage(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000, [("Alpha One", 16_000_000)])
          + _roster("MIA", 180_000_000, [("Beta Two", 16_000_000)]))
    bad = get_trade_legality.invoke({
        "legs": _balanced_legs(), "season": "2026-27",
        "evaluation_date": "2027-01-19", "trade_deadline_date": "not-a-date"})
    assert bad["ok"] is False
    assert "trade_deadline_date" in bad.get("error", "")


def test_unknown_keys_error_names_valid_keys_and_suggestions():
    from analyst.tools.common import _execute_tool_bounded
    from langchain_core.tools import StructuredTool

    def probe(season: str = "", team: str = "", players: str = "") -> dict:
        return {"tool": "probe", "ok": True}

    tool = StructuredTool.from_function(probe, name="probe", description="Probe tool")
    result = asyncio.run(_execute_tool_bounded(
        {"probe": tool}, "probe", {"season": "2026-27", "teams": "MIA", "playrs": "x"}))
    assert result["ok"] is False
    assert result["reason"] == "unknown_input_keys"
    assert result["valid_keys"] == ["players", "season", "team"]
    assert "team" in result["key_suggestions"]["teams"]
    assert "players" in result["key_suggestions"]["playrs"]
    assert "valid keys for probe" in result["error"]
    assert "did you mean" in result["error"]
