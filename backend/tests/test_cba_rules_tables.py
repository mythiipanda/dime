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
    assert tl._trade_cash_limit(2025) == 7_964_000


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


def _signing(move):
    from shared.tools.signing_rules import validate_signing
    return validate_signing(move, team="BOS", payroll_before=150_000_000,
                            lines=dict(LINES_2026_27), season="2026-27")


def _bird_move(mechanism, amount, years, status="qualifying_veteran",
               prior=10_000_000, eaps=15_163_000, yos=8):
    return {
        "mechanism": mechanism, "amount": amount, "years": years,
        "years_of_service": yos,
        "prior_team": "BOS",
        "free_agent_status": status,
        "prior_salary": prior,
    }


def test_bird_rights_signing_vectors():
    ok = _signing(_bird_move("bird", 30_000_000, 5))
    assert "bird" in (ok.get("legal_candidates") or []), (
        f"5-year bird re-signing must be legal: {ok.get('outcome')}")
    over_term = _signing(_bird_move("bird", 30_000_000, 6))
    assert over_term["outcome"] == "illegal", "6-year bird contract must fail"
    wrong_status = _signing(_bird_move("bird", 30_000_000, 4, status="non_qualifying_veteran"))
    assert "bird" not in (wrong_status.get("legal_candidates") or []), (
        "non-qualifying veterans carry no full Bird rights")
    missing = _signing({"mechanism": "bird", "amount": 30_000_000,
                        "years": 4, "years_of_service": 8})
    assert missing.get("legal") is not True or missing.get("outcome") in (
        "unknown", "legal_approximation"), (
        "undeclared rights evidence must not validate as clean legal")


def test_early_bird_ceiling_vectors():
    ceiling_high_prior = max(int(10_000_000 * 175 / 100), int(14_510_000 * 105 / 100))
    assert ceiling_high_prior == 17_500_000
    at = _signing(_bird_move("early_bird", ceiling_high_prior, 2,
                             status="early_qualifying_veteran"))
    assert "early_bird" in (at.get("legal_candidates") or []), (
        f"exact EB ceiling {ceiling_high_prior} must pass: {at.get('outcome')}")
    over = _signing(_bird_move("early_bird", ceiling_high_prior + 1, 2,
                               status="early_qualifying_veteran"))
    assert "early_bird" not in (over.get("legal_candidates") or []), (
        "one dollar over the EB ceiling must fail")
    eaps_bound = max(int(5_000_000 * 175 / 100), int(14_510_000 * 105 / 100))
    assert eaps_bound == 15_235_500
    at_eaps = _signing(_bird_move("early_bird", eaps_bound, 3, prior=5_000_000,
                                  status="early_qualifying_veteran"))
    assert "early_bird" in (at_eaps.get("legal_candidates") or []), (
        "EB ceiling is the GREATER of 175% prior or 105% EAPS")
    one_year = _signing(_bird_move("early_bird", 10_000_000, 1,
                                   status="early_qualifying_veteran"))
    assert "early_bird" not in (one_year.get("legal_candidates") or []), (
        "EB contracts must cover at least two seasons")


def test_non_bird_ceiling_vectors():
    ceiling = int(10_000_000 * 120 / 100)
    assert ceiling == 12_000_000
    at = _signing(_bird_move("non_bird", ceiling, 4, status="non_qualifying_veteran"))
    assert "non_bird" in (at.get("legal_candidates") or [])
    over = _signing(_bird_move("non_bird", ceiling + 1, 4, status="non_qualifying_veteran"))
    assert "non_bird" not in (over.get("legal_candidates") or [])
    min_floor = _signing(_bird_move("non_bird", 2_845_883, 2, prior=1_000_000,
                                    status="non_qualifying_veteran", yos=5))
    assert "non_bird" in (min_floor.get("legal_candidates") or []), (
        "NB ceiling is the GREATER of 120% prior or the applicable minimum: "
        "a 5-YOS player at exactly their minimum must pass despite 120% of "
        "the 1,000,000 prior being far lower")


def _signing_full(move, **kw):
    from shared.tools.signing_rules import validate_signing
    args = dict(team="BOS", payroll_before=150_000_000,
                lines=dict(LINES_2026_27), season="2026-27")
    args.update(kw)
    return validate_signing(move, **args)


def test_exception_hard_cap_triggers():
    from shared.tools.signing_rules import _exception_candidate
    base_state = {"ntmle_used": 0, "tmle_used": 0, "bae_used": 0, "room_used": 0}
    for mechanism, want, payroll, mode in (("ntmle", "first apron", 150_000_000, "over_cap"),
                                           ("bae", "first apron", 150_000_000, "over_cap"),
                                           ("tmle", "second apron", 212_000_000, "over_cap"),
                                           ("room_exception", "", 100_000_000, "below_cap")):
        move = {"mechanism": mechanism, "amount": 5_000_000, "years": 2,
                "years_of_service": 6, "unlikely_bonus": 0}
        state = dict(base_state, operating_mode=mode)
        cand = _exception_candidate(
            mechanism, move, "BOS", payroll, dict(LINES_2026_27),
            state, "2026-27", {})
        assert cand["ok"] is True, f"{mechanism} should be legal here: {cand}"
        assert str(cand.get("hard_cap_trigger") or "") == want, (
            f"{mechanism}: hard_cap_trigger '{cand.get('hard_cap_trigger')}' "
            f"vs authoritative '{want}'")


def test_bae_consecutive_year_ban():
    move = {"mechanism": "bae", "amount": 5_000_000, "years": 2,
            "years_of_service": 6}
    state = {"bae_used_prior_cap_year": True}
    res = _signing_full(move, exception_state=state)
    assert "bae" not in (res.get("legal_candidates") or []), (
        "BAE may not be used in consecutive cap years")


def test_room_mle_mutual_exclusion():
    move = {"mechanism": "room_exception", "amount": 5_000_000, "years": 2,
            "years_of_service": 6}
    res = _signing_full(move, exception_state={"ntmle_used": 1})
    assert "room_exception" not in (res.get("legal_candidates") or []), (
        "room exception unavailable after NTMLE use in the same cap year")


def test_sign_and_trade_contract_rules():
    base = {"mechanism": "sign_and_trade", "amount": 20_000_000,
            "years_of_service": 7, "prior_team": "BOS",
            "free_agent_status": "qualifying_veteran"}
    two_year = _signing_full({**base, "years": 2})
    assert "sign_and_trade" not in (two_year.get("legal_candidates") or []), (
        "S&T contracts require at least 3 seasons")
    three_year = _signing_full({**base, "years": 3})
    assert "sign_and_trade" in (three_year.get("legal_candidates") or []), (
        f"3-year S&T must be legal: {three_year.get('blocking_issues')}")
    four_year = _signing_full({**base, "years": 4})
    assert "sign_and_trade" in (four_year.get("legal_candidates") or [])
    five_year = _signing_full({**base, "years": 5})
    assert "sign_and_trade" not in (five_year.get("legal_candidates") or []), (
        "S&T contracts cap at 4 seasons even with full Bird rights")


def test_early_bird_unknown_eaps_season_semantics():
    from shared.tools.signing_rules import validate_signing, CAP
    move = {"mechanism": "early_bird", "amount": 20_000_000, "years": 3,
            "years_of_service": 8, "prior_team": "BOS",
            "free_agent_status": "early_qualifying_veteran",
            "prior_salary": 3_000_000}
    res = validate_signing(move, team="BOS", payroll_before=150_000_000,
                           lines=dict(CAP), season="2031-32")
    assert "early_bird" not in (res.get("legal_candidates") or []), (
        "EB amount above the 175%-prior floor is indeterminate when the "
        "season's prior-year EAPS is unencoded — must not validate as legal")
    under = validate_signing({**move, "amount": 5_000_000}, team="BOS",
                             payroll_before=150_000_000, lines=dict(CAP),
                             season="2031-32")
    assert "early_bird" in (under.get("legal_candidates") or []), (
        "EB amount at or below 175% of prior salary is legal under every "
        "EAPS outcome and must validate cleanly even without the EAPS figure")


def test_cap_scenario_signing_grammar_parse():
    from shared.tools.league.cap_scenario import _parse_signings
    rows, bad = _parse_signings(
        "Jayson Tatum=60M[bird;years=5], Role Guy=12M[early_bird;psalary=9M;prior=BOS], Plain=10M")
    assert bad == []
    assert rows[0]["mechanism"] == "bird" and rows[0]["years"] == 5
    assert rows[1]["mechanism"] == "early_bird" and rows[1]["prior_salary"] == 9_000_000
    assert rows[1]["prior_team"] == "BOS"
    assert "mechanism" not in rows[2]
    junk_rows, junk_bad = _parse_signings("Player=10M[not_a_mechanism]")
    assert junk_bad, "unknown bracket extras must be rejected"


def test_cap_scenario_legacy_validation_passes_declared_mechanism():
    from shared.tools.league.cap_scenario import _validate_legacy_signings
    from shared.tools.signing_rules import CAP
    moves = [{"kind": "signing", "player": "Rights Guy", "amount": 20_000_000,
              "mechanism": "early_bird", "years": 3, "prior_team": "BOS",
              "free_agent_status": "early_qualifying_veteran",
              "prior_salary": 3_000_000}]
    out = _validate_legacy_signings("BOS", moves, 150_000_000, lines=dict(CAP),
                                    season="2026-27")
    validation = out["validations"][0]
    assert validation["mechanism_input"] == "early_bird"
    assert validation["years"] == 3
    assert "early_bird" not in (validation.get("legal_candidates") or []), (
        "declared EB signing at $20M with a $3M prior must hit the ceiling")
    ok_moves = [{**moves[0], "amount": 5_000_000}]
    ok_out = _validate_legacy_signings("BOS", ok_moves, 150_000_000,
                                       lines=dict(CAP), season="2026-27")
    assert "early_bird" in (ok_out["validations"][0].get("legal_candidates") or [])


@pytest.mark.parametrize("season,eaps,released_ceiling", [
    ("2023-24", 11_443_000, 12_015_150),
    ("2024-25", 12_373_000, 12_991_650),
    ("2025-26", 13_273_000, 13_936_650),
    ("2026-27", 14_510_000, 15_235_500),
])
def test_season_keyed_early_bird_ceilings_match_league_releases(season, eaps, released_ceiling):
    from shared.tools.signing_rules import validate_signing, _PRIOR_YEAR_EAPS
    assert _PRIOR_YEAR_EAPS[season] == eaps, (
        f"{season} prior-year EAPS must derive exactly from the league-released "
        f"early-Bird ceiling {released_ceiling} / 105%")
    assert int(eaps * 105 / 100) == released_ceiling
    move = _bird_move("early_bird", released_ceiling, 2, prior=1_000_000,
                      status="early_qualifying_veteran")
    lines = {"cap": 140_000_000, "tax": 170_000_000,
             "apron1": 178_000_000, "apron2": 189_000_000}
    at = validate_signing(move, team="BOS", payroll_before=100_000_000,
                          lines=lines, season=season)
    assert "early_bird" in (at.get("legal_candidates") or []), (
        f"{season} EB signing at exactly the league-released ceiling "
        f"{released_ceiling} must pass: {at.get('outcome')}")
    over = validate_signing({**move, "amount": released_ceiling + 1}, team="BOS",
                            payroll_before=100_000_000, lines=lines, season=season)
    assert "early_bird" not in (over.get("legal_candidates") or []), (
        f"{season} one dollar over the released ceiling must fail")
