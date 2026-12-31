import json

from shared.tools import get_trade_check, get_trade_legality
from shared.tools.league.cap_scenario import get_cap_scenario
from shared.tools.league.trade_contracts import evaluate_result_contracts
from shared.tools.league.trade_verdict import build_trade_verdict
from backend.tests.test_trade_salary_integrity import (
    _memory_salary_con,
    _memory_salary_row,
    _use_memory_store,
)


def _trade_rows(filler_salary=100_000_000):
    return [
        _memory_salary_row("Known Out", "BOS", 10_000_000),
        _memory_salary_row("Null Mystery", "BOS", None),
        _memory_salary_row("Bos Filler", "BOS", filler_salary),
        _memory_salary_row("Incoming Star", "MIA", 10_000_000),
        _memory_salary_row("Mia Filler", "MIA", 100_000_000),
    ]


def _use_rows(monkeypatch, rows):
    con = _memory_salary_con(rows)
    _use_memory_store(monkeypatch, con)
    return con


def _trade_args():
    return {"team_a": "BOS", "players_a": "Known Out",
            "team_b": "MIA", "players_b": "Incoming Star",
            "season": "2025-26"}


def _legality_args():
    return {"legs": json.dumps([
        {"from": "BOS", "to": "MIA", "players": "Known Out"},
        {"from": "MIA", "to": "BOS", "players": "Incoming Star"},
    ]), "season": "2025-26"}


def test_trade_check_null_roster_salary_is_tri_state_not_exact(monkeypatch):
    con = _use_rows(monkeypatch, _trade_rows())
    try:
        out = get_trade_check.invoke(_trade_args())
    finally:
        con.close()
    assert out["ok"] is True
    rows = out["rows"]
    partial = rows["team_a"]
    exact = rows["team_b"]
    assert rows["legal"] is None
    assert rows["issues"] == []
    assert partial["amount_unknown"] is True
    assert partial["payroll_semantics"] == "known_amounts_partial_sum"
    assert partial["payroll"] is None
    assert partial["payroll_known"] == 110_000_000
    assert partial["payroll_upper_bound"] is None
    assert partial["payroll_after"] is None
    assert partial["payroll_after_known"] == 110_000_000
    assert partial["payroll_after_upper_bound"] is None
    assert partial["over_tax"] is None
    assert partial["over_apron1"] is None
    assert partial["over_apron2"] is None
    assert partial["room_apron1"] is None
    assert partial["room_apron1_upper_bound"] == 85_945_000
    assert partial["room_apron2"] is None
    assert partial["room_apron2_upper_bound"] == 97_824_000
    assert partial["payroll_rule_state"] == "unknown_partial_payroll"
    assert partial["hard_cap_violations"] is None
    assert partial["hard_cap_violation_state"] == "unknown_partial_payroll"
    assert partial["hard_cap_nonviolation_provable"] is False
    units = out["declared_column_semantics"]
    assert units["payroll_after_known"]["unit"] == "usd_dollars"
    assert units["room_apron1_upper_bound"]["unit"] == "usd_dollars"
    assert exact["payroll"] == 110_000_000
    assert exact["payroll_after"] == 110_000_000
    assert exact["over_tax"] is False
    assert exact["over_apron1"] is False
    assert exact["over_apron2"] is False
    assert exact["room_apron1"] == 85_945_000
    assert exact["hard_cap_violations"] == []
    assert exact["hard_cap_nonviolation_provable"] is True


def test_analyst_trade_check_preserves_possible_issues_for_unknown_payroll(monkeypatch):
    from analyst.tools.cba import register

    con = _use_rows(monkeypatch, [
        _memory_salary_row("Derrick White", "BOS", 10_000_000),
        _memory_salary_row("Unknown Salary", "BOS", None),
        _memory_salary_row("Bam Adebayo", "MIA", 10_000_000),
    ])
    args = {"team_a": "BOS", "players_a": "Derrick White",
            "team_b": "MIA", "players_b": "Bam Adebayo", "season": "2025-26"}
    try:
        source = get_trade_check.invoke(args)["rows"]
        result = register()["get_trade_check"].invoke(args)
    finally:
        con.close()
    assert result["ok"] is True, result
    assert result["legal"] is None
    assert result["issues"] == []
    assert source["possible_issues"]
    assert result["possible_issues"] == source["possible_issues"]


def test_trade_legality_null_roster_salary_contract_is_mutation_proof(monkeypatch):
    con = _use_rows(monkeypatch, _trade_rows())
    try:
        out = get_trade_legality.invoke(_legality_args())
    finally:
        con.close()
    assert out["ok"] is True
    assert out["legal"] is None
    assert out["issues"] == []
    row = next(item for item in out["rows"] if item["team"] == "BOS")
    assert row["payroll_before"] is None
    assert row["payroll_before_known"] == 110_000_000
    assert row["payroll_before_upper_bound"] is None
    assert row["payroll_after"] is None
    assert row["payroll_after_known"] == 110_000_000
    assert row["payroll_after_upper_bound"] is None
    assert row["matching_ok"] is None
    assert row["over_apron1"] is None
    assert row["over_apron2"] is None
    assert row["room_apron1"] is None
    assert row["room_apron1_upper_bound"] == 85_945_000
    assert row["hard_cap_violations"] is None
    assert row["hard_cap_nonviolation_provable"] is False
    assert evaluate_result_contracts(out) == []

    mutations = []
    payroll_numeric = json.loads(json.dumps(out))
    payroll_numeric["rows"][0]["payroll_after"] = 110_000_000
    mutations.append(payroll_numeric)
    payroll_known = json.loads(json.dumps(out))
    payroll_known["rows"][0]["payroll_after_known"] += 1
    mutations.append(payroll_known)
    apron_false = json.loads(json.dumps(out))
    apron_false["rows"][0]["over_apron1"] = False
    mutations.append(apron_false)
    room_upper = json.loads(json.dumps(out))
    room_upper["rows"][0]["room_apron1_upper_bound"] += 1
    mutations.append(room_upper)
    hardcap_exact = json.loads(json.dumps(out))
    hardcap_exact["rows"][0]["hard_cap_violations"] = []
    hardcap_exact["rows"][0]["hard_cap_violation_state"] = "exact"
    hardcap_exact["rows"][0]["hard_cap_nonviolation_provable"] = True
    mutations.append(hardcap_exact)
    legal_false = json.loads(json.dumps(out))
    legal_false["legal"] = False
    mutations.append(legal_false)
    for index, mutated in enumerate(mutations):
        assert evaluate_result_contracts(mutated), f"mutation {index} was not caught"


def test_trade_verdict_preserves_partial_bounds_and_unknown_matching(monkeypatch):
    con = _use_rows(monkeypatch, _trade_rows())
    try:
        out = get_trade_legality.invoke(_legality_args())
    finally:
        con.close()
    verdict = build_trade_verdict(
        "get_trade_legality", out["rows"], out["meta"], out["legal"])
    team = next(item for item in verdict["teams"] if item["team"] == "BOS")
    assert team["payroll_after"] is None
    assert team["payroll_after_known"] == 110_000_000
    assert team["payroll_after_upper_bound"] is None
    assert team["matching_failed"] is None
    assert team["matching_margin"] is None
    assert team["cap_room_after"] is None
    assert team["cap_room_after_upper_bound"] == 44_647_000
    assert team["apron1_room"] is None
    assert team["apron1_room_upper_bound"] == 85_945_000
    exact = next(item for item in verdict["teams"] if item["team"] == "MIA")
    assert exact["payroll_after"] == 110_000_000
    assert exact["matching_failed"] is False
    assert exact["apron1_room"] == 85_945_000


def test_unknown_nonnegative_salary_cannot_flip_saturated_apron_true(monkeypatch):
    con = _use_rows(monkeypatch, _trade_rows(filler_salary=210_000_000))
    try:
        out = get_trade_check.invoke(_trade_args())
    finally:
        con.close()
    row = out["rows"]["team_a"]
    assert row["payroll_after"] is None
    assert row["payroll_after_known"] == 220_000_000
    assert row["payroll_rule_state"] == "exact"
    assert row["over_tax"] is True
    assert row["over_apron1"] is True
    assert row["over_apron2"] is True
    assert row["over_apron1"] is not False
    assert row["over_apron2"] is not False
    assert out["rows"]["legal"] is True


def _scenario_rows(null_salary):
    rows = [_memory_salary_row("Null Mystery", "BOS", null_salary),
            _memory_salary_row("Known One", "BOS", 10_000_000)]
    rows.extend(_memory_salary_row(f"Bos Filler {index}", "BOS", 9_000_000)
                for index in range(11))
    return rows


def test_cap_scenario_null_roster_salary_is_tri_state_not_exact(monkeypatch):
    con = _use_rows(monkeypatch, _scenario_rows(None))
    try:
        out = get_cap_scenario.invoke({
            "team": "BOS", "signings": "New Guy=12M", "season": "2025-26"})
    finally:
        con.close()
    assert out["ok"] is True
    assert out["legal"] is None
    assert out["issues"] == []
    summary = out["summary"]
    assert summary["amount_unknown"] is True
    assert summary["payroll_before"] is None
    assert summary["payroll_before_known"] == 109_000_000
    assert summary["payroll_before_upper_bound"] is None
    assert summary["payroll_after"] is None
    assert summary["payroll_after_known"] == 121_000_000
    assert summary["payroll_after_upper_bound"] is None
    assert summary["delta"] == 12_000_000
    assert summary["team_salary_after"] is None
    assert summary["cap_room"] is None
    assert summary["cap_room_upper_bound"] == 33_647_000
    assert summary["room_apron1"] is None
    assert summary["room_apron1_upper_bound"] == 74_945_000
    assert summary["room_apron2"] is None
    assert summary["room_apron2_upper_bound"] == 86_824_000
    assert summary["over_tax"] is None
    assert summary["over_apron1"] is None
    assert summary["over_apron2"] is None
    assert summary["hard_cap"] is None
    assert summary["hard_cap_violations"] is None
    assert summary["hard_cap_nonviolation_provable"] is False
    assert summary["payroll_rule_state"] == "unknown_partial_payroll"
    units = out["declared_column_semantics"]
    assert units["payroll_after_known"]["unit"] == "usd_dollars"
    assert units["cap_room_upper_bound"]["unit"] == "usd_dollars"
    assert units["post_move_apron_room_upper_bound"]["unit"] == "usd_dollars"
    assert out["rows"][0]["payroll"] is None
    assert out["rows"][0]["payroll_known"] == 109_000_000
    validation = out["signing_validations"][0]
    assert validation["outcome"] == "unknown"
    assert validation["legal"] is None
    assert validation["mechanism_selected"] is None
    assert validation["legal_candidates"] == []
    assert validation["post_move_payroll"] is None
    assert validation["post_move_payroll_known"] == 121_000_000
    assert validation["hard_cap_violations"] is None
    assert validation["hard_cap_nonviolation_provable"] is False
    statuses = {row["threshold"]: row["status"] for row in out["restrictions"]}
    assert statuses["cap"] == "unknown"
    assert statuses["tax"] == "unknown"
    assert statuses["first apron"] == "unknown"
    assert statuses["second apron"] == "unknown"


def test_cap_scenario_exact_inputs_preserve_exact_booleans(monkeypatch):
    con = _use_rows(monkeypatch, _scenario_rows(9_000_000))
    try:
        out = get_cap_scenario.invoke({
            "team": "BOS", "signings": "New Guy=12M", "season": "2025-26"})
    finally:
        con.close()
    summary = out["summary"]
    assert out["legal"] is True
    assert summary["amount_unknown"] is False
    assert summary["payroll_before"] == 118_000_000
    assert summary["payroll_after"] == 130_000_000
    assert summary["cap_room"] == 24_647_000
    assert summary["over_tax"] is False
    assert summary["over_apron1"] is False
    assert summary["over_apron2"] is False
    assert summary["hard_cap"] == ""
    assert summary["hard_cap_violations"] == []
    assert summary["hard_cap_nonviolation_provable"] is True
    validation = out["signing_validations"][0]
    assert validation["outcome"] == "legal_approximation"
    assert validation["legal"] is True
    assert validation["mechanism_selected"] == "cap_room"


def test_certain_hard_cap_violation_survives_unknown_upper_payroll(monkeypatch):
    rows = [_memory_salary_row("Null Mystery", "BOS", None),
            _memory_salary_row("Known One", "BOS", 10_000_000)]
    rows.extend(_memory_salary_row(f"Bos Filler {index}", "BOS", 16_000_000)
                for index in range(11))
    con = _use_rows(monkeypatch, rows)
    try:
        out = get_cap_scenario.invoke({
            "team": "BOS", "signings": "New Guy=10M[ntmle]", "season": "2025-26"})
    finally:
        con.close()
    assert out["legal"] is False
    assert any("transaction is prohibited" in issue or "signing is prohibited" in issue
               for issue in out["issues"])
    summary = out["summary"]
    assert summary["over_apron1"] is True
    assert summary["over_apron2"] is None
    assert summary["hard_cap_violations"] is None
    assert summary["hard_cap_violations_lower_bound"] == ["first apron"]
    assert summary["hard_cap_nonviolation_provable"] is False
    validation = out["signing_validations"][0]
    assert validation["legal"] is False
    assert validation["outcome"] == "illegal"
    assert validation["hard_cap_violations_lower_bound"] == ["first apron"]


def test_scenario_trade_certain_hard_cap_issue_is_not_downgraded():
    from shared.tools.league.cap_scenario import _trade_matching_result
    lines = {"cap": 154_647_000, "tax": 187_895_000,
             "apron1": 195_945_000, "apron2": 207_824_000}
    state = {"over_apron1": True, "over_apron2": True}
    matching, hard_cap, issues = _trade_matching_result(
        "BOS", ["Out One", "Out Two"], ["In One"], 20_000_000, 10_000_000,
        220_000_000, state, 0, "2025-26", None, lines, payroll_partial=True)
    assert hard_cap == "second apron"
    assert any("transaction is prohibited" in issue for issue in issues)
    assert matching["legal"] is False
    assert matching["hard_cap_violations"] == ["second apron"]
    assert "hard_cap_violations_lower_bound" not in matching
    assert not matching.get("possible_issues")
