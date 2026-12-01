import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.league.cap_projection_rules import (
    _half_up,
    compensation_map,
    equal_installments,
    estimated_average_player_salary,
    setoff_amount,
    _EAPS_2026_27,
)

money = st.integers(0, 300_000_000)


@given(amount=money, years=st.integers(-2, 15))
@settings(max_examples=500)
def test_equal_installments_conservation_and_sign(amount, years):
    inst = equal_installments(amount, years)
    if years <= 0:
        assert inst == 0
        return
    assert inst >= 0
    assert inst * years <= amount + years
    assert inst * years >= amount - years


@given(a=money, b=money, years=st.integers(1, 10))
@settings(max_examples=400)
def test_equal_installments_monotone(a, b, years):
    if a <= b:
        assert equal_installments(a, years) <= equal_installments(b, years)


@given(value=st.floats(0, 1e6, allow_nan=False))
@settings(max_examples=400)
def test_half_up_exact_rounding(value):
    out = _half_up(value)
    assert isinstance(out, int)
    assert abs(out - value) <= 0.5
    frac = value - int(value)
    if frac == 0.5:
        assert out == int(value) + 1


@given(comp=money, yos=st.integers(0, 20))
@settings(max_examples=400)
def test_setoff_never_negative_never_exceeds_half(comp, yos):
    excess, minimum = setoff_amount(comp, yos, "2026-27", None)
    assert excess >= 0
    assert minimum >= 0
    assert excess <= (comp + 1) // 2 + 1


@given(comp=money)
@settings(max_examples=300)
def test_setoff_rookie_minimum_boundary(comp):
    excess0, min0 = setoff_amount(comp, 0, "2026-27", None)
    excess1, min1 = setoff_amount(comp, 1, "2026-27", None)
    assert min0 <= min1


@given(comp=st.integers(0, 2_000_000))
@settings(max_examples=200)
def test_setoff_zero_excess_below_minimum(comp):
    excess, minimum = setoff_amount(comp, 2, "2026-27", None)
    if comp <= minimum:
        assert excess == 0


@given(start_year=st.integers(2024, 2035))
@settings(max_examples=200)
def test_eaps_monotone_nondecreasing(start_year):
    season = f"{start_year}-{(start_year + 1) % 100:02d}"
    value, note = estimated_average_player_salary(season)
    assert value >= _EAPS_2026_27
    assert isinstance(value, int)
    assert note


def test_eaps_base_year_exact():
    value, _ = estimated_average_player_salary("2026-27")
    assert value == _EAPS_2026_27
    v25, _ = estimated_average_player_salary("2025-26")
    assert v25 == _EAPS_2026_27


@given(years_future=st.integers(1, 8))
@settings(max_examples=100)
def test_eaps_compounding_rate(years_future):
    start = 2026 + years_future
    season = f"{start}-{(start + 1) % 100:02d}"
    value, _ = estimated_average_player_salary(season)
    expected = _EAPS_2026_27
    for _ in range(years_future):
        expected = int(expected * 1.045 + 0.5)
    assert value == expected


def season_list():
    return st.lists(st.sampled_from(["2025-26", "2026-27", "2027-28", "2028-29"]), min_size=1, max_size=4, unique=True)


@given(scalar=st.one_of(st.none(), money), seasons=season_list())
@settings(max_examples=300)
def test_compensation_map_scalar_broadcast(scalar, seasons):
    raw = {"subsequent_compensation": scalar} if scalar is not None else {}
    out = compensation_map(raw, seasons)
    if scalar is None:
        assert out == {}
    else:
        assert out == {s: scalar for s in seasons}
    assert set(out.keys()) <= set(seasons)


@given(seasons=season_list(), noise=st.dictionaries(st.text(), st.integers(), max_size=3))
@settings(max_examples=300)
def test_compensation_map_never_crashes_on_garbage(seasons, noise):
    out = compensation_map(noise, seasons)
    assert isinstance(out, dict)
    assert set(out.keys()) <= set(seasons)
    assert all(isinstance(v, int) and v >= 0 for v in out.values())


@given(amount=money, seasons=season_list())
@settings(max_examples=200)
def test_compensation_map_explicit_beats_scalar(amount, seasons):
    target = seasons[0]
    raw = {"compensation_by_season": {target: amount}, "subsequent_compensation": amount + 5_000_000}
    out = compensation_map(raw, seasons)
    assert out.get(target) == amount
    assert len(out) == 1
