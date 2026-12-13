from hypothesis import given, settings, strategies as st

from shared.tools.league.waivers import waiver_dead_money

salary = st.integers(min_value=0, max_value=60_000_000)
guaranteed = st.integers(min_value=0, max_value=200_000_000)


@given(sal=salary, guar=guaranteed,
       years=st.integers(min_value=1, max_value=6),
       stretch=st.booleans())
@settings(max_examples=300, deadline=None, derandomize=True)
def test_dead_cap_never_negative_never_exposes_nan(sal, guar, years, stretch):
    result = waiver_dead_money(sal, guar, years, stretch=stretch)
    for key in ("dead_cap", "relief", "guaranteed", "stretched_amount", "stretched_dead_cap"):
        value = result[key]
        assert isinstance(value, int)
        assert value >= 0
    assert result["dead_cap"] + result["relief"] == result["dead_cap"] + (max(0, sal) - result["dead_cap"])


@given(sal=salary, guar=guaranteed, years=st.integers(min_value=1, max_value=6))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_pre_sep1_stretch_conservation_within_rounding(sal, guar, years):
    result = waiver_dead_money(sal, guar, years, stretch=True)
    total = result["stretched_dead_cap"] * result["stretch_years"]
    drift = abs(total - result["stretched_amount"])
    assert drift <= result["stretch_years"], f"rounding drift {drift} exceeds per-year rounding bound"
    schedule = result["stretched_installments"]
    assert len(schedule) == result["stretch_years"]
    assert sum(schedule) == result["stretched_amount"]
    quotient, remainder = divmod(result["stretched_amount"], result["stretch_years"])
    high = quotient + (1 if remainder else 0)
    assert all(quotient <= share <= high for share in schedule)


@given(future=st.integers(min_value=0, max_value=5))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_stretch_years_always_odd_and_positive(future):
    result = waiver_dead_money(10_000_000, 20_000_000, future + 1, stretch=True,
                               future_years_remaining=future, waiver_window="post_sep1")
    assert result["stretch_years"] == 2 * future + 1
    assert result["stretch_years"] % 2 == 1
    assert result["stretch_years"] >= 1


@given(sal=salary, guar=guaranteed, years=st.integers(min_value=1, max_value=6))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_non_stretch_dead_cap_bounded_by_salary(sal, guar, years):
    result = waiver_dead_money(sal, guar, years, stretch=False)
    assert result["dead_cap"] <= max(0, sal)
    assert result["stretch_years"] == 0


@given(sal=salary, years=st.integers(min_value=1, max_value=6),
       stretch=st.booleans())
@settings(max_examples=200, deadline=None, derandomize=True)
def test_zero_guaranteed_means_zero_dead_cap(sal, years, stretch):
    result = waiver_dead_money(sal, 0, years, stretch=stretch)
    assert result["dead_cap"] == 0
    assert result["guaranteed"] == 0


@given(sal=salary, guar=guaranteed, years=st.integers(min_value=1, max_value=6))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_more_guarantee_never_less_dead_cap(sal, guar, years):
    low = waiver_dead_money(sal, guar, years)
    high = waiver_dead_money(sal, guar + 1_000_000, years)
    assert high["dead_cap"] >= low["dead_cap"]


@given(guar=guaranteed, years=st.integers(min_value=1, max_value=6),
       stretch=st.booleans())
@settings(max_examples=100, deadline=None, derandomize=True)
def test_none_guaranteed_defaults_to_full_salary(guar, years, stretch):
    sal = 12_000_000
    defaulted = waiver_dead_money(sal, None, years, stretch=stretch)
    explicit = waiver_dead_money(sal, sal, years, stretch=stretch)
    assert defaulted["guaranteed"] == explicit["guaranteed"] == sal


def test_non_finite_inputs_never_crash():
    for bad in (float("nan"), float("inf"), float("-inf")):
        result = waiver_dead_money(bad, None, 2)
        assert result["dead_cap"] >= 0
        result = waiver_dead_money(10_000_000, bad, 2, stretch=True)
        assert result["dead_cap"] >= 0
        assert all(isinstance(result[k], int) for k in ("dead_cap", "stretched_dead_cap"))


def test_inf_guaranteed_falls_back_to_full_salary_documented_default():
    result = waiver_dead_money(10_000_000, float("inf"), 2)
    assert result["guaranteed"] == 10_000_000


@given(sal=salary, guar=guaranteed)
@settings(max_examples=150, deadline=None, derandomize=True)
def test_post_sep1_current_year_keeps_allocation(sal, guar):
    result = waiver_dead_money(sal, guar, 3, stretch=True,
                               future_years_remaining=2, waiver_window="post_sep1")
    expected_current = min(float(max(0, sal)), float(guar))
    assert abs(result["dead_cap"] - round(expected_current)) <= 1
