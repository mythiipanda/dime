import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import frozen_pick_year
from shared.tools.cap_holds import calculate_unsigned_first_round_draft_hold
from shared.tools.league.trade_legality import (
    _STEPIEN_WINDOW,
    _frozen_pick_issues,
    _in_stepien_window,
    _stepien_issues,
)


@given(season_start=st.integers(min_value=2020, max_value=2030),
       base_year=st.integers(min_value=2020, max_value=2040))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_stepien_window_semantics(season_start, base_year):
    inside = _in_stepien_window(base_year, season_start)
    assert inside == (season_start < base_year <= season_start + _STEPIEN_WINDOW)
    assert not _in_stepien_window(season_start, season_start)
    assert _in_stepien_window(season_start + 1, season_start)
    assert _in_stepien_window(season_start + _STEPIEN_WINDOW, season_start)
    assert not _in_stepien_window(season_start + _STEPIEN_WINDOW + 1,
                                  season_start)


@given(season_start=st.integers(min_value=2023, max_value=2030),
       missing_years=st.lists(
           st.integers(min_value=0, max_value=8), max_size=6, unique=True))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_stepien_issues_iff_consecutive_firsts_missing(season_start,
                                                       missing_years):
    all_years = set(range(season_start + 1,
                          season_start + _STEPIEN_WINDOW + 2))
    owned = set(all_years)
    for offset in missing_years:
        owned.discard(season_start + 1 + offset)
    issues = _stepien_issues("BOS", owned, season_start)
    expected_pairs = 0
    for y in range(season_start + 1, season_start + _STEPIEN_WINDOW):
        if y not in owned and (y + 1) not in owned:
            expected_pairs += 1
    assert len(issues) == expected_pairs, (
        f"owned={sorted(owned)} issues={issues!r} "
        f"expected_pairs={expected_pairs}")
    if expected_pairs == 0:
        assert not issues


@given(season_start=st.integers(min_value=2023, max_value=2030),
       owned_offsets=st.sets(
           st.integers(min_value=1, max_value=_STEPIEN_WINDOW), max_size=7))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_full_inventory_never_stepien_violation(season_start, owned_offsets):
    owned = {season_start + offset for offset in range(1, 8)}
    assert not _stepien_issues("BOS", owned, season_start)
    dense = {season_start + offset for offset in owned_offsets}
    dense.update({season_start + 1, season_start + 2})
    issues = _stepien_issues("BOS", dense, season_start)
    for issue in issues:
        assert "Stepien" in issue


@given(year_shift=st.integers(min_value=-1, max_value=9),
       round_no=st.integers(min_value=1, max_value=2),
       swap=st.booleans(),
       season_start=st.integers(min_value=2023, max_value=2030))
@settings(max_examples=600, deadline=None, derandomize=True)
def test_frozen_pick_only_exact_year_first_round_non_swap(year_shift,
                                                          round_no, swap,
                                                          season_start):
    frozen_year = season_start + 8
    pick = {"year": frozen_year + year_shift, "round": round_no,
            "swap": swap}
    issues = _frozen_pick_issues("BOS", [pick], season_start)
    frozen = (not swap and round_no == 1
              and frozen_year + year_shift == frozen_year)
    assert bool(issues) == frozen, (
        f"pick={pick!r} frozen_year={frozen_year} issues={issues!r}")
    for issue in issues:
        assert str(frozen_year) in issue
        assert "frozen" in issue


def test_frozen_pick_year_2026_27():
    assert frozen_pick_year("2026-27") == 2034
    assert frozen_pick_year("not-a-season") is None
    assert _frozen_pick_issues("BOS", [{"year": 2033, "round": 1,
                                        "swap": False}], None) == []


@given(scale_amount=st.integers(min_value=1_000_000, max_value=15_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_rookie_scale_hold_is_exactly_120_percent(scale_amount):
    result = calculate_unsigned_first_round_draft_hold(
        rookie_scale_amount=scale_amount,
        input_exactness={"rookie_scale_amount": "official_exact"},
        provenance={"rookie_scale_amount": "test"},
        integer_rounding="floor")
    expected = scale_amount * 6 // 5
    assert result["amount"] == expected, (
        f"hold {result['amount']} != 120% of {scale_amount} "
        f"({expected})")
    assert result["hold_rule"] == (
        "unsigned_first_round_pick_120_percent_of_rookie_scale")
    if scale_amount * 6 % 5:
        with pytest.raises(ValueError):
            calculate_unsigned_first_round_draft_hold(
                rookie_scale_amount=scale_amount,
                input_exactness={"rookie_scale_amount": "official_exact"},
                provenance={"rookie_scale_amount": "test"},
                integer_rounding="exact")


@given(scale_a=st.integers(min_value=1_000_000, max_value=15_000_000),
       delta=st.integers(min_value=1, max_value=5_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_rookie_scale_hold_monotone_in_slot_amount(scale_a, delta):
    def hold(amount):
        return calculate_unsigned_first_round_draft_hold(
            rookie_scale_amount=amount,
            input_exactness={"rookie_scale_amount": "official_exact"},
            provenance={"rookie_scale_amount": "test"},
            integer_rounding="floor")["amount"]
    assert hold(scale_a + delta) > hold(scale_a)


def _mirror_pick(year, rnd, swap):
    return {"year": year, "round": rnd, "swap": swap}


@given(year=st.integers(min_value=2027, max_value=2033),
       swap=st.booleans())
@settings(max_examples=200, deadline=None, derandomize=True)
def test_swap_symmetry_in_frozen_rule(year, swap):
    season_start = 2026
    frozen_year = season_start + 8
    if year == frozen_year and not swap:
        out = _frozen_pick_issues("A", [_mirror_pick(year, 1, swap)],
                                  season_start)
        assert out
    else:
        out = _frozen_pick_issues("A", [_mirror_pick(year, 1, swap)],
                                  season_start)
        assert not out
    if year == frozen_year:
        swap_pick = _frozen_pick_issues("A", [_mirror_pick(year, 1, True)],
                                        season_start)
        straight = _frozen_pick_issues("A", [_mirror_pick(year, 1, False)],
                                       season_start)
        assert not swap_pick and straight, (
            "swaps must be exempt while straight firsts freeze")
