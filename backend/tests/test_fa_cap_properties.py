import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import CAP
from shared.tools.signing_rules import (
    EXCEPTION_RULES,
    MINIMUM_PROJECTED_CAP_2027,
    OFFICIAL_EXCEPTION_AMOUNTS,
    _bird_candidate,
    _exception_candidate,
    minimum_salary,
    scaled_exception_rules,
)

LINES = dict(CAP)
AMOUNTS_2026 = OFFICIAL_EXCEPTION_AMOUNTS["2026-27"]


def _move(amount, years=2):
    return {"amount": amount, "years": years, "unlikely_bonus": 0,
            "free_agent_context": {}}


def _state(**kw):
    state = {"operating_mode": "over_cap", "room_used": 0, "ntmle_used": 0,
             "tmle_used": 0, "bae_used": 0, "bae_used_prior_cap_year": False}
    state.update(kw)
    return state


def _exc(mechanism, amount, payroll_before, state=None, years=2):
    return _exception_candidate(mechanism, _move(amount, years), "BOS",
                                payroll_before, LINES, state or _state(),
                                "2026-27", AMOUNTS_2026)


@given(payroll=st.integers(min_value=150_000_000, max_value=260_000_000))
@settings(max_examples=500, deadline=None, derandomize=True)
def test_ntmle_bae_hard_cap_flips_exactly_at_first_apron(payroll):
    amount = 5_000_000
    post = payroll + amount
    for mechanism in ("ntmle", "bae"):
        result = _exc(mechanism, amount, payroll)
        over = post > LINES["apron1"]
        assert result["ok"] == (not over), (
            f"{mechanism} flip wrong: payroll={payroll} post={post} "
            f"apron1={LINES['apron1']} ok={result['ok']} "
            f"reason={result.get('reason')!r}")


@given(payroll=st.integers(min_value=170_000_000, max_value=260_000_000))
@settings(max_examples=500, deadline=None, derandomize=True)
def test_tmle_window_is_between_the_aprons(payroll):
    amount = 3_000_000
    post = payroll + amount
    result = _exc("tmle", amount, payroll)
    expected = LINES["apron1"] < post <= LINES["apron2"]
    assert result["ok"] == expected, (
        f"tmle window wrong: payroll={payroll} post={post} "
        f"ok={result['ok']} reason={result.get('reason')!r}")


@given(amount=st.integers(min_value=1, max_value=9_366_000),
       years=st.integers(min_value=1, max_value=3))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_exception_mutual_exclusion(amount, years):
    other_used = {"ntmle_used": 1, "tmle_used": 1, "bae_used": 1}
    room_after_other = _exc("room_exception", amount, 130_000_000,
                            state=_state(**{k: v for k, v in
                                            other_used.items()}),
                            years=years)
    assert not room_after_other["ok"]
    for mechanism in ("ntmle", "tmle", "bae"):
        after_room = _exc(mechanism, min(amount, 5_000_000), 130_000_000,
                          state=_state(room_used=1), years=years)
        assert not after_room["ok"], (
            f"{mechanism} available after room use: {after_room!r}")


def test_exact_2026_27_exception_amounts():
    rules = scaled_exception_rules(LINES, season="2026-27")
    assert rules["room_exception"]["amount"] == 9_366_000
    assert rules["ntmle"]["amount"] == 15_044_000
    assert rules["tmle"]["amount"] == 6_064_000
    assert rules["bae"]["amount"] == 5_477_000
    for mechanism in rules:
        assert rules[mechanism]["amount"] == AMOUNTS_2026[mechanism]


def test_2027_28_projection_scales_with_projected_cap():
    projected_lines = {"cap": MINIMUM_PROJECTED_CAP_2027, "tax": 1,
                       "apron1": 2, "apron2": 3}
    assert MINIMUM_PROJECTED_CAP_2027 == 181_457_100
    rules = scaled_exception_rules(projected_lines, season="2027-28")
    base = scaled_exception_rules(LINES, season="2026-27")
    for mechanism, rule in rules.items():
        if rule["amount_basis"].startswith("warehouse-style exact"):
            assert rule["amount"] >= base[mechanism]["amount"], (
                f"{mechanism} shrank under a larger cap: "
                f"{rule['amount']} < {base[mechanism]['amount']}")


@given(yos_a=st.integers(min_value=0, max_value=9),
       extra=st.integers(min_value=1, max_value=3))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_minimum_salary_monotone_in_service(yos_a, extra):
    low = minimum_salary(yos_a, "2026-27", LINES)
    high = minimum_salary(yos_a + extra, "2026-27", LINES)
    assert low is not None and high is not None
    assert high >= low, (
        f"minimum salary regression: yos={yos_a} -> {low}, "
        f"yos={yos_a + extra} -> {high}")


def _bird_move(amount, prior, years, status, match=True):
    return {"amount": amount, "years": years, "unlikely_bonus": 0,
            "prior_salary": prior, "years_of_service": 5,
            "free_agent_context": {
                "free_agent_status": status,
                "prior_team_matches_signing_team": match,
                "prior_salary": prior}}


@given(status=st.sampled_from(["qualifying_veteran",
                               "early_qualifying_veteran",
                               "non_qualifying_veteran"]))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_bird_rights_nesting(status):
    move = _bird_move(4_000_000, 10_000_000, 2, status)
    bird = _bird_candidate("bird", move, LINES, "2026-27")
    early = _bird_candidate("early_bird", move, LINES, "2026-27")
    if bird["ok"]:
        assert early["ok"], f"bird ok but early_bird not: {early!r}"
    if status == "qualifying_veteran":
        assert bird["ok"], f"qualifying veteran denied bird: {bird!r}"
    if status == "non_qualifying_veteran":
        assert not bird["ok"], f"non-qualifying granted bird: {bird!r}"
        assert not early["ok"], (
            f"non-qualifying granted early bird: {early!r}")
    away = _bird_move(4_000_000, 10_000_000, 2, status, match=False)
    for mechanism in ("bird", "early_bird", "non_bird"):
        result = _bird_candidate(mechanism, away, LINES, "2026-27")
        assert not result["ok"], (
            f"{mechanism} rights granted without prior team: {result!r}")


@given(cap_a=st.integers(min_value=140_000_000, max_value=190_000_000),
       growth=st.integers(min_value=1_000_000, max_value=20_000_000))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_scaled_exceptions_monotone_in_cap(cap_a, growth):
    small = scaled_exception_rules(
        {"cap": cap_a, "tax": 1, "apron1": 2, "apron2": 3},
        season="2030-31")
    big = scaled_exception_rules(
        {"cap": cap_a + growth, "tax": 1, "apron1": 2, "apron2": 3},
        season="2030-31")
    for mechanism in EXCEPTION_RULES:
        assert big[mechanism]["amount"] >= small[mechanism]["amount"], (
            f"{mechanism} shrank with bigger cap: cap {cap_a} -> "
            f"{cap_a + growth}, amount {small[mechanism]['amount']} -> "
            f"{big[mechanism]['amount']}")
