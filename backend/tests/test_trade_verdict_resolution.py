import copy
import sys
from pathlib import Path

import pytest

_BACKEND = str(Path(__file__).resolve().parent.parent)
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from shared.tools.league.trade_verdict import VERDICT_TEAM_KEYS, build_trade_verdict  # noqa: E402
from tests.contract_corpus_checker import load_corpus  # noqa: E402

META = {
    "season": "2026-27",
    "cap_lines": {"cap": 160000000, "tax": 195000000, "apron1": 205000000, "apron2": 215000000},
}

LEGALITY_ROWS = [
    {"team": "BOS", "players_out": ["Alpha"], "players_in": ["Beta"],
     "outgoing": 16000000, "incoming": 15000000,
     "payroll_before": 189000000, "payroll_after": 188000000,
     "allowed_incoming": 20000000, "match_rule": "standard", "matching_ok": True,
     "hard_cap": "", "picks_out": [], "picks_in": []},
    {"team": "NYK", "players_out": ["Beta"], "players_in": ["Alpha"],
     "outgoing": 15000000, "incoming": 16000000,
     "payroll_before": 170000000, "payroll_after": 171000000,
     "allowed_incoming": 19000000, "match_rule": "standard", "matching_ok": True,
     "hard_cap": "", "picks_out": [], "picks_in": []},
]


def _legal(example):
    rows = example["result"]["rows"]
    if example["tool"] == "get_trade_check":
        if isinstance(rows, dict):
            return rows.get("legal")
        legal = example["result"].get("legal")
        if legal is None:
            side_a = next((row for row in rows if row.get("side") == "team_a"), None)
            legal = side_a.get("legal") if side_a else None
        return legal
    return example["result"].get("legal")


def test_corpus_verdict_blocks_are_byte_identical_oracle_replays():
    corpus = load_corpus()
    for example in corpus["verdict_examples"]:
        result = example["result"]
        replayed = build_trade_verdict(example["tool"], result["rows"], result.get("meta"), _legal(example))
        assert replayed == result["verdict"], (
            f"{example['name']}: the committed corpus verdict block drifted from the Python oracle — "
            "the host contract fixture no longer proves cross-language agreement")


def test_verdict_team_keys_are_always_present_with_explicit_nulls():
    verdict = build_trade_verdict("get_trade_legality", LEGALITY_ROWS, META, True)
    for entry in verdict["teams"]:
        for key in VERDICT_TEAM_KEYS:
            assert key in entry, f"verdict team must always carry {key} — the host validates presence, not values"
    assert "decisive_margin" in verdict


def test_matching_margin_is_allowed_minus_incoming_and_mutates_with_inputs():
    verdict = build_trade_verdict("get_trade_legality", LEGALITY_ROWS, META, True)
    bos = verdict["teams"][0]
    assert bos["matching_margin"] == 20000000 - 15000000
    mutated = copy.deepcopy(LEGALITY_ROWS)
    mutated[0]["allowed_incoming"] -= 1000
    changed = build_trade_verdict("get_trade_legality", mutated, META, True)
    assert changed["teams"][0]["matching_margin"] == bos["matching_margin"] - 1000, (
        "matching margin must be derived from the declared rows, never a constant")


def test_trade_check_payroll_after_falls_back_to_matching_arithmetic():
    rows = {
        "team_a": {"team": "BOS", "out": 10000000, "players": ["Alpha"], "payroll": 100000000, "allowed_in": 20000000},
        "team_b": {"team": "NYK", "out": 12000000, "players": ["Beta"], "payroll": 90000000, "allowed_in": 25000000},
        "legal": True,
    }
    verdict = build_trade_verdict("get_trade_check", rows, META, True)
    by_team = {entry["team"]: entry for entry in verdict["teams"]}
    assert by_team["BOS"]["payroll_after"] == 100000000 - 10000000 + 12000000
    assert by_team["NYK"]["payroll_after"] == 90000000 - 12000000 + 10000000


def test_legality_payroll_after_is_never_recomputed_when_undeclared():
    rows = copy.deepcopy(LEGALITY_ROWS)
    for row in rows:
        del row["payroll_after"]
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    for entry in verdict["teams"]:
        assert entry["payroll_after"] is None, (
            "the legality evaluator owns payroll_after; when it does not declare it the verdict must say null, "
            "not a host-style recomputation")
        assert entry["cap_room_after"] is None


def test_declared_hard_cap_causes_beat_any_inference():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0].update({
        "hard_cap": "second apron",
        "payroll_after": 214000000,
        "aggregates": True,
        "cash_out": 1100000,
        "hard_cap_causes": {"second apron": ["sign-and-trade"]},
        "hard_cap_violations": [],
    })
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    line = verdict["teams"][0]["hard_cap_lines"][0]
    assert line["causes"] == ["sign-and-trade"], (
        "declared evaluator causes are authoritative — the old host inference would have "
        "fabricated 'aggregation' and 'sending cash' for this exact row")


def test_inference_only_fires_when_nothing_is_declared():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0].update({
        "hard_cap": "second apron",
        "payroll_after": 214000000,
        "aggregates": True,
        "cash_out": 1100000,
    })
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    line = verdict["teams"][0]["hard_cap_lines"][0]
    assert line["causes"] == ["aggregation", "sending cash"]


def test_declared_violations_override_room_arithmetic():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0].update({
        "hard_cap": "first apron",
        "payroll_after": 200000000,
        "hard_cap_violations": ["first apron"],
    })
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    line = verdict["teams"][0]["hard_cap_lines"][0]
    assert line["room"] == 5000000
    assert line["violated"] is True, "a declared violation stands even when raw room arithmetic looks clean"
    rows[0]["hard_cap_violations"] = []
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    assert verdict["teams"][0]["hard_cap_lines"][0]["violated"] is False


def test_matching_failed_is_evaluator_truth_not_host_comparison():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0]["incoming"] = 21000000
    rows[0]["matching_ok"] = True
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    assert verdict["teams"][0]["matching_failed"] is False, (
        "matching_ok declared by the evaluator is authoritative even when raw incoming exceeds allowed incoming "
        "(trade-kicker adjusted matching bases make the naive comparison wrong)")
    rows[0]["matching_ok"] = False
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    assert verdict["teams"][0]["matching_failed"] is True


def test_decisive_margin_prefers_negative_margins_and_tracks_legality():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0]["incoming"] = 24000000
    rows[0]["matching_ok"] = False
    verdict = build_trade_verdict("get_trade_legality", rows, META, False)
    margin = verdict["decisive_margin"]
    assert margin["team"] == "BOS"
    assert margin["rule"] == "salary matching"
    assert margin["margin"] == 20000000 - 24000000
    mutated = copy.deepcopy(rows)
    mutated[0]["allowed_incoming"] += 500
    changed = build_trade_verdict("get_trade_legality", mutated, META, False)
    assert changed["decisive_margin"]["margin"] == margin["margin"] + 500, (
        "the decisive margin must move with the declared inputs")


def test_decisive_margin_absent_when_legal_with_no_margin_data():
    verdict = build_trade_verdict("get_trade_legality", [
        {"team": "BOS"}, {"team": "NYK"},
    ], None, True)
    assert verdict is not None
    for entry in verdict["teams"]:
        assert entry["matching_margin"] is None
        assert entry["hard_cap_lines"] == []


def test_cap_line_rooms_are_line_minus_payroll():
    verdict = build_trade_verdict("get_trade_legality", LEGALITY_ROWS, META, True)
    bos = verdict["teams"][0]
    assert bos["cap_room_after"] == 160000000 - 188000000
    assert bos["apron1_room"] == 205000000 - 188000000
    assert bos["apron2_room"] == 215000000 - 188000000


def test_declared_room_overrides_win_over_cap_line_arithmetic():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0]["cap_room_after"] = 123
    rows[0]["room_apron1"] = 456
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    bos = verdict["teams"][0]
    assert bos["cap_room_after"] == 123
    assert bos["apron1_room"] == 456


def test_outgoing_matching_falls_back_through_declared_keys():
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0]["outgoing_matching"] = 17000000
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    assert verdict["teams"][0]["outgoing_matching"] == 17000000
    verdict = build_trade_verdict("get_trade_legality", LEGALITY_ROWS, META, True)
    assert verdict["teams"][0]["outgoing_matching"] == 16000000


def test_unknown_tool_and_malformed_rows_resolve_to_none():
    assert build_trade_verdict("get_cap_table", LEGALITY_ROWS, META, True) is None
    assert build_trade_verdict("get_trade_check", {"team_a": {"team": "BOS"}}, META, True) is None
    assert build_trade_verdict("get_trade_legality", [], META, True) is None
    assert build_trade_verdict("get_trade_legality", [{"team": ""}, {"team": ""}], META, True) is None


@pytest.mark.parametrize("apron,amount_key", [("first apron", "apron1"), ("second apron", "apron2")])
def test_hard_cap_line_amount_matches_cap_lines(apron, amount_key):
    rows = copy.deepcopy(LEGALITY_ROWS)
    rows[0].update({"hard_cap": apron, "payroll_after": 200000000, "hard_cap_violations": []})
    verdict = build_trade_verdict("get_trade_legality", rows, META, True)
    line = verdict["teams"][0]["hard_cap_lines"][0]
    assert line["amount"] == META["cap_lines"][amount_key]
    assert line["room"] == line["amount"] - 200000000
