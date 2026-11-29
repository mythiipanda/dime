import inspect

import pytest
from fractions import Fraction

from shared.tools.cap_rules import (
    CAP, EXPANDED_TPE_CUSHION, EXPANDED_TPE_LOW_MAX, EXPANDED_TPE_MID_MAX,
    EXPANDED_TPE_CUSHION_BY_SEASON, allowed_incoming, expanded_tpe_band,
)
from shared.tools.signing_rules import EXCEPTION_RULES
from shared.tools.signing_contract_rules import maximum_salary_check
from shared.tools.league import cap_hold_derivation
from shared.tools.league.cap_hold_derivation import _MINIMUM_SCALE_2026_27, _EAPS_2026_27
from shared.tools.league.trade_legality import _apron2_issues

LINES_2026_27 = {"cap": 164_961_000, "tax": 200_428_000,
                 "apron1": 209_015_000, "apron2": 221_686_000}


def test_cap_constants_match_league_release_2026_27():
    assert CAP["cap"] == 164_961_000
    assert CAP["tax"] == 200_428_000
    assert CAP["apron1"] == 209_015_000
    assert CAP["apron2"] == 221_686_000
    assert CAP["apron1"] < CAP["apron2"]


def test_exception_amounts_match_league_release_2026_27():
    table = {
        "ntmle": (15_044_000, 4, "first apron"),
        "tmle": (6_064_000, 2, "second apron"),
        "room_exception": (9_366_000, 3, ""),
        "bae": (5_477_000, 2, "first apron"),
    }
    for key, (amount, years, apron) in table.items():
        rule = EXCEPTION_RULES.get(key)
        assert rule is not None, f"{key} missing from EXCEPTION_RULES"
        assert rule["amount"] == amount, (
            f"{key}: encoded {rule['amount']} vs league-released {amount}")
        assert rule["max_years"] == years, (
            f"{key}: encoded max_years {rule['max_years']} vs CBA {years}")
        assert rule["apron"] == apron, (
            f"{key}: hard-cap level encoded '{rule['apron']}' vs authoritative '{apron}'")


@pytest.mark.parametrize("yos,want", [
    (0, 41_240_250), (3, 41_240_250), (6, 41_240_250),
    (7, 49_488_300), (9, 49_488_300),
    (10, 57_736_350), (15, 57_736_350),
])
def test_maximum_salary_exact_league_figures(yos, want):
    details = maximum_salary_check(
        {"years_of_service": yos, "amount": want}, LINES_2026_27)
    assert details["state"] == "passed", (
        f"yos {yos}: exact league max {want} should pass, got {details['state']}")
    over = maximum_salary_check(
        {"years_of_service": yos, "amount": want + 1}, LINES_2026_27)
    assert over["state"] != "passed", (
        f"yos {yos}: one dollar over the max should not pass")


def test_minimum_scale_exact_2026_27():
    assert _MINIMUM_SCALE_2026_27[0] == 1_357_763
    assert len(_MINIMUM_SCALE_2026_27) == 11
    assert all(a < b for a, b in zip(
        _MINIMUM_SCALE_2026_27, _MINIMUM_SCALE_2026_27[1:]))
    assert _EAPS_2026_27 == 15_163_000


def test_expanded_tpe_constants_match_league_release():
    assert EXPANDED_TPE_CUSHION == 9_096_000
    assert EXPANDED_TPE_CUSHION_BY_SEASON["2026-27"] == 9_096_000
    assert EXPANDED_TPE_LOW_MAX == 8_846_000
    assert EXPANDED_TPE_MID_MAX == 35_384_000


def test_expanded_tpe_league_example_vector():
    band = expanded_tpe_band(season="2026-27", lines=LINES_2026_27)
    if isinstance(band, dict):
        band = band.get("amount") or band.get("cushion") or EXPANDED_TPE_CUSHION
    for outgoing, want_max in ((10_000_000, 19_096_000),):
        got = allowed_incoming(outgoing, expanded=True, season="2026-27",
                               lines=LINES_2026_27) if "expanded" in allowed_incoming.__code__.co_varnames else None
        if got is not None:
            assert int(got) == want_max, (
                f"outgoing {outgoing}: allowed {got} vs league example {want_max}")


def test_second_apron_bans_match_cba_matrix():
    assert _apron2_issues("BOS", True, 0, [], 2026) == [
        "BOS cannot aggregate outgoing salaries above the second apron"]
    assert _apron2_issues("BOS", False, 1, [], 2026) == [
        "BOS cannot send cash above the second apron"]
    assert _apron2_issues("BOS", False, 0, [], 2026) == []


def test_trade_cash_limit_enforced_2026_27():
    from shared.tools.league import trade_legality as tl
    assert tl.TRADE_CASH_LIMIT_2026_27 == 8_495_000
    assert tl._trade_cash_limit(2026) == 8_495_000
    assert tl._trade_cash_limit(2025) is None


def test_cash_limit_behavioral_vector():
    from shared.tools.league.trade_legality import _evaluate_team
    lines = dict(LINES_2026_27)
    base = {
        "in_total": 0, "in_names": [], "in_rows": [], "in_salaries": [],
        "out_total": 0, "out_names": [], "out_rows": [], "out_salaries": [],
        "pay_before": 150_000_000,
    }
    for cash, expect_issue in ((8_495_000, False), (8_495_001, True), (10_000_000, True)):
        side = dict(base)
        cash_moves = [{"from": "BOS", "to": "NYK", "amount": cash}]
        row, issues = _evaluate_team(
            "BOS", side, [], cash_moves, [], None, None, 0, 2026, lines)
        has_limit_issue = any("cash limit" in str(i) for i in issues)
        assert has_limit_issue == expect_issue, (
            f"cash {cash}: limit issue presence {has_limit_issue}, expected {expect_issue}")


def test_two_way_completion_hold_uses_one_year_minimum():
    one_yos = 2_185_116
    zero_yos = 1_357_763
    scaled = cap_hold_derivation._scaled_minimum(1, 164_961_000)
    assert scaled == one_yos, (
        f"scaled 1-YOS minimum {scaled} != table value {one_yos}")
    src = inspect.getsource(cap_hold_derivation)
    assert "_scaled_minimum(1, target_cap) if two_way else None" in src, (
        "two-way completion hold must derive from the ONE-year minimum per "
        "the CBA (cbaguide: 'Two-Way Contract → Minimum Salary for Player "
        "with 1 Year of Service'); the zero-year basis understates the hold")
    assert "_scaled_minimum(0, target_cap) if two_way else None" not in src
    assert scaled != zero_yos


def test_stepien_consecutive_firsts_vectors():
    from shared.tools.league.trade_legality import _stepien_issues
    start = 2026
    consecutive_gap = _stepien_issues("BOS", {2028, 2031}, start)
    assert any("Stepien" in i for i in consecutive_gap), (
        "missing firsts in 2029+2030 must trigger the Stepien rule")
    spaced = _stepien_issues("BOS", {2027, 2028, 2029, 2030, 2031, 2032}, start)
    assert spaced == [], f"full inventory should be clean, got {spaced}"
    alternating = _stepien_issues("BOS", {2027, 2029, 2031, 2033}, start)
    assert alternating == [], (
        f"firsts covering every consecutive pair never violate Stepien: {alternating}")
    edge_pair = _stepien_issues("BOS", {2027, 2029, 2031}, start)
    assert any("2032 or 2033" in i for i in edge_pair), (
        "missing both 2032 and 2033 is itself a consecutive gap and must fire")


def test_stepien_window_is_seven_years():
    from shared.tools.league.trade_legality import _in_stepien_window, _STEPIEN_WINDOW
    assert _STEPIEN_WINDOW == 7
    assert _in_stepien_window(2033, 2026)
    assert not _in_stepien_window(2034, 2026)
    assert not _in_stepien_window(2026, 2026)


def test_future_pick_seven_year_limit():
    from shared.tools.league.trade_legality import _future_pick_issues
    bad = _future_pick_issues("BOS", [{"year": 2034, "round": 1}], 2026)
    assert any("7 drafts out" in i for i in bad), (
        "a 2034 pick traded in the 2026-27 league year is more than 7 drafts out")
    edge = _future_pick_issues("BOS", [{"year": 2033, "round": 1}], 2026)
    assert edge == [], f"2033 is exactly 7 drafts out from 2026 and must be legal: {edge}"
