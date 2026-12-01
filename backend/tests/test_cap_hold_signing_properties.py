import sys
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_holds import (
    ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP,
    RIGHTS_EARLY_QUALIFYING, RIGHTS_NON_QUALIFYING, RIGHTS_QUALIFYING,
    ROOKIE_SCALE_NONE, ROOKIE_SCALE_COMPLETED_SECOND_OPTION_YEAR,
    _base_percentage, _integer_amount, _maximum_salary, _ordinary_max_tier,
    calculate_cap_hold, calculate_unsigned_first_round_draft_hold)

salary = st.integers(min_value=1, max_value=70_000_000)
rounding = st.sampled_from([ROUND_FLOOR, ROUND_CEILING, ROUND_HALF_UP])


@given(num=st.integers(min_value=0, max_value=10**12),
       den=st.integers(min_value=1, max_value=10**6),
       mode=rounding)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_integer_amount_rounding_ordering(num, den, mode):
    value = Fraction(num, den)
    result = _integer_amount(value, mode)
    assert isinstance(result, int)
    assert abs(result - float(value)) <= 1
    floor = _integer_amount(value, ROUND_FLOOR)
    ceil = _integer_amount(value, ROUND_CEILING)
    half = _integer_amount(value, ROUND_HALF_UP)
    assert floor <= half <= ceil
    assert ceil - floor <= 1
    if value.denominator == 1:
        assert result == value.numerator


@given(num=st.integers(min_value=1, max_value=10**9),
       den=st.integers(min_value=2, max_value=10**6))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_integer_amount_exact_raises_on_non_integral(num, den):
    value = Fraction(num, den)
    if value.denominator == 1:
        assert _integer_amount(value, "exact") == value.numerator
    else:
        with pytest.raises(ValueError):
            _integer_amount(value, "exact")


@given(yos=st.integers(min_value=0, max_value=25))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_max_tier_monotonic_in_service(yos):
    tier = _ordinary_max_tier(yos)
    assert tier in (25, 30, 35)
    if yos + 1 <= 25:
        assert _ordinary_max_tier(yos + 1) >= tier


@given(cap=st.integers(min_value=100_000_000, max_value=250_000_000),
       tier=st.sampled_from([25, 30, 35]),
       prior=salary)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_maximum_salary_never_below_prior_105(cap, tier, prior):
    maximum, basis = _maximum_salary(cap, tier, prior)
    pct_cap = Fraction(cap * tier, 100)
    pct_prior = Fraction(prior * 105, 100)
    assert maximum == max(pct_cap, pct_prior)
    if pct_prior > pct_cap:
        assert "105" in basis
    else:
        assert str(tier) in basis


@given(prior=salary, eaps=st.integers(min_value=1_000_000, max_value=20_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_rights_ladder_ordering(prior, eaps):
    band_pct = {}
    for rights in (RIGHTS_NON_QUALIFYING, RIGHTS_EARLY_QUALIFYING, RIGHTS_QUALIFYING):
        pct, rule, band = _base_percentage(prior, eaps, rights, ROOKIE_SCALE_NONE)
        band_pct[rights] = pct
        assert pct > 1
    assert band_pct[RIGHTS_QUALIFYING] >= band_pct[RIGHTS_EARLY_QUALIFYING]
    assert band_pct[RIGHTS_EARLY_QUALIFYING] >= band_pct[RIGHTS_NON_QUALIFYING]


@given(prior=salary, eaps=st.integers(min_value=1_000_000, max_value=20_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_rookie_scale_completion_dominates_veteran(prior, eaps):
    rookie_pct, _, _ = _base_percentage(
        prior, eaps, RIGHTS_QUALIFYING, ROOKIE_SCALE_COMPLETED_SECOND_OPTION_YEAR)
    vet_pct, _, _ = _base_percentage(prior, eaps, RIGHTS_QUALIFYING, ROOKIE_SCALE_NONE)
    assert rookie_pct >= vet_pct


exactness = {"official_exact": "official_exact"}
prov = {"official_exact": "test"}


def _hold_kwargs(prior, final, cap, eaps, mode):
    return dict(prior_salary=prior, final_prior_contract_salary=final,
                years_of_service=5, rights_classification=RIGHTS_QUALIFYING,
                rookie_scale_status=ROOKIE_SCALE_NONE, max_player_tier=30,
                target_salary_cap=cap, prior_year_eaps=eaps,
                applicable_minimum=1_200_000, target_unreimbursed_minimum=2_000_000,
                input_exactness={"years_of_service": "official_exact",
                                 "rights_classification": "official_exact",
                                 "rookie_scale_status": "official_exact",
                                 "max_player_tier": "official_exact",
                                 "completed_two_way_contract": "official_exact",
                                 "restricted_free_agent": "official_exact",
                                 "prior_salary": "official_exact",
                                 "final_prior_contract_salary": "official_exact",
                                 "target_salary_cap": "official_exact",
                                 "prior_year_eaps": "official_exact",
                                 "applicable_minimum": "official_exact",
                                 "target_unreimbursed_minimum": "official_exact"},
                provenance={"years_of_service": "test",
                            "rights_classification": "test",
                            "rookie_scale_status": "test",
                            "max_player_tier": "test",
                            "completed_two_way_contract": "test",
                            "restricted_free_agent": "test",
                            "prior_salary": "test",
                            "final_prior_contract_salary": "test",
                            "target_salary_cap": "test",
                            "prior_year_eaps": "test",
                            "applicable_minimum": "test",
                            "target_unreimbursed_minimum": "test"},
                integer_rounding=mode)


@given(prior=salary, final=salary,
       cap=st.integers(min_value=100_000_000, max_value=250_000_000),
       eaps=st.integers(min_value=1_000_000, max_value=20_000_000),
       mode=rounding)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_cap_hold_floor_and_never_negative(prior, final, cap, eaps, mode):
    result = calculate_cap_hold(**_hold_kwargs(prior, final, cap, eaps, mode))
    amount = result["amount"]
    assert isinstance(amount, int)
    assert amount >= 0
    assert amount >= 2_000_000 - 1


@given(prior=salary, final=salary,
       cap=st.integers(min_value=100_000_000, max_value=250_000_000),
       eaps=st.integers(min_value=1_000_000, max_value=20_000_000),
       mode=rounding)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_cap_hold_clamp_consistent_with_adjustments(prior, final, cap, eaps, mode):
    result = calculate_cap_hold(**_hold_kwargs(prior, final, cap, eaps, mode))
    maximum, _ = _maximum_salary(cap, 30, final)
    if "maximum_salary_clamp" in result["adjustments"]:
        assert result["amount"] <= int(maximum) + 1


@given(scale=st.integers(min_value=1_000_000, max_value=15_000_000),
       mode=rounding)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_unsigned_pick_hold_exactly_120_percent(scale, mode):
    result = calculate_unsigned_first_round_draft_hold(
        rookie_scale_amount=scale,
        input_exactness={"rookie_scale_amount": "official_exact"},
        provenance={"rookie_scale_amount": "test"},
        integer_rounding=mode)
    expected = Fraction(scale * 6, 5)
    assert abs(result["amount"] - float(expected)) <= 1
    assert result["amount"] >= scale


@given(scale_a=st.integers(min_value=1_000_000, max_value=15_000_000),
       delta=st.integers(min_value=1, max_value=1_000_000))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_unsigned_pick_hold_monotone_in_scale(scale_a, delta):
    kw = dict(input_exactness={"rookie_scale_amount": "official_exact"},
              provenance={"rookie_scale_amount": "test"},
              integer_rounding=ROUND_FLOOR)
    low = calculate_unsigned_first_round_draft_hold(rookie_scale_amount=scale_a, **kw)
    high = calculate_unsigned_first_round_draft_hold(rookie_scale_amount=scale_a + delta, **kw)
    assert high["amount"] >= low["amount"]


@given(base=st.integers(min_value=1_000_000, max_value=30_000_000),
       cap=st.integers(min_value=100_000_000, max_value=250_000_000),
       delta=st.integers(min_value=1, max_value=50_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_exception_scaling_monotone_in_cap(base, cap, delta):
    from shared.tools.signing_rules import _scaled_whole_dollars
    anchor = 136_021_000
    low = _scaled_whole_dollars(base, cap, anchor, "floor")
    high = _scaled_whole_dollars(base, cap + delta, anchor, "floor")
    assert low is not None and high is not None
    assert high >= low


@given(base=st.integers(min_value=1_000_000, max_value=30_000_000),
       cap=st.integers(min_value=100_000_000, max_value=250_000_000),
       anchor=st.integers(min_value=100_000_000, max_value=200_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_exception_scaling_exact_ratio_floor(base, cap, anchor):
    from shared.tools.signing_rules import _scaled_whole_dollars
    result = _scaled_whole_dollars(base, cap, anchor, "floor")
    assert result is not None
    exact = Fraction(base) * cap / anchor
    assert result == int(exact)
    nearest = _scaled_whole_dollars(base, cap, anchor, "nearest_half_up")
    assert abs(nearest - float(exact)) <= 0.5 or nearest == int(exact + Fraction(1, 2))


@given(yos=st.integers(min_value=0, max_value=9))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_minimum_salary_monotone_in_service(yos):
    from shared.tools.signing_rules import minimum_salary
    low = minimum_salary(yos, "2026-27")
    high = minimum_salary(yos + 1, "2026-27")
    if low is not None and high is not None:
        assert high >= low
        assert low > 0


def test_minimum_salary_clamps_extreme_service():
    from shared.tools.signing_rules import minimum_salary
    assert minimum_salary(0, "2026-27") == minimum_salary(-5, "2026-27")
    assert minimum_salary(10, "2026-27") == minimum_salary(99, "2026-27")
    assert minimum_salary(10, "2026-27") >= minimum_salary(0, "2026-27")
