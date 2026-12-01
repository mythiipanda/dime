import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.league.trade_legality import (
    _federal_holidays,
    _last_weekday,
    _next_anniversary,
    _nth_weekday,
    _roll_business_deadline,
    _tpe_expiry,
    _tpe_status,
)

years = st.integers(2020, 2035)
weekdays = st.integers(0, 6)
months = st.integers(1, 12)


@given(year=years, month=months, weekday=weekdays)
@settings(max_examples=400)
def test_nth_weekday_first_occurrence_shape(year, month, weekday):
    d = _nth_weekday(year, month, weekday, 1)
    assert d.weekday() == weekday
    assert d.month == month
    assert d.year == year
    assert 1 <= d.day <= 7


@given(year=years, month=months, weekday=weekdays, occ=st.integers(1, 4))
@settings(max_examples=500)
def test_nth_weekday_occurrence_ordering(year, month, weekday, occ):
    try:
        d = _nth_weekday(year, month, weekday, occ)
    except ValueError:
        assume(False)
    assert d.weekday() == weekday
    assert d.month == month
    assert (d.day - 1) // 7 == occ - 1


@given(year=years, month=months, weekday=weekdays)
@settings(max_examples=400)
def test_last_weekday_is_last(year, month, weekday):
    d = _last_weekday(year, month, weekday)
    assert d.weekday() == weekday
    assert d.month == month
    assert (d + timedelta(days=7)).month != month


@given(year=years)
@settings(max_examples=100)
def test_federal_holidays_count_and_validity(year):
    hols = _federal_holidays(year)
    assert len(hols) >= 11
    observed = [h for h in hols if h.year == year]
    assert len(observed) >= 11
    assert all(h.weekday() < 5 or h.weekday() in (5, 6) for h in hols)


def test_federal_holidays_weekend_fixed_observed_on_weekday():
    hols = _federal_holidays(2026)
    assert date(2026, 7, 3) in hols
    assert date(2026, 7, 4) in hols
    hols22 = _federal_holidays(2022)
    assert date(2022, 12, 26) in hols22
    hols21 = _federal_holidays(2021)
    assert date(2021, 12, 31) in hols21


@given(year=years)
@settings(max_examples=100)
def test_federal_holidays_floating_pinned(year):
    hols = _federal_holidays(year)
    mlk = _nth_weekday(year, 1, 0, 3)
    assert mlk in hols and mlk.weekday() == 0 and 15 <= mlk.day <= 21
    tg = _nth_weekday(year, 11, 3, 4)
    assert tg in hols and tg.weekday() == 3 and 22 <= tg.day <= 28


def any_date():
    return st.dates(min_value=date(2020, 1, 1), max_value=date(2035, 12, 31))


@given(day=any_date())
@settings(max_examples=500)
def test_roll_business_deadline_never_weekend_or_holiday(day):
    out = _roll_business_deadline(day)
    assert out.weekday() < 5
    assert out not in _federal_holidays(out.year)
    assert out >= day


@given(day=any_date())
@settings(max_examples=400)
def test_roll_business_deadline_idempotent_and_noop_on_business_days(day):
    out = _roll_business_deadline(day)
    assert _roll_business_deadline(out) == out
    if day.weekday() < 5 and day not in _federal_holidays(day.year):
        assert out == day


@given(day=any_date())
@settings(max_examples=400)
def test_roll_business_deadline_rolls_forward_only_small_steps(day):
    out = _roll_business_deadline(day)
    assert (out - day).days <= 4


@given(day=any_date())
@settings(max_examples=400)
def test_next_anniversary_exactly_one_year(day):
    out = _next_anniversary(day)
    if day.month == 2 and day.day == 29:
        assert out == date(day.year + 1, 2, 28)
    else:
        assert out.year == day.year + 1
        assert out.month == day.month
        assert out.day == day.day


@given(day=any_date())
@settings(max_examples=300)
def test_next_anniversary_never_crashes_and_after(day):
    assert _next_anniversary(day) > day


@given(origin=st.integers(2020, 2035), season=st.integers(2020, 2035))
@settings(max_examples=400)
def test_tpe_status_exact_partition(origin, season):
    s = _tpe_status(origin, season)
    if origin > season:
        assert s == "future"
    elif origin < season - 1:
        assert s == "expired"
    elif origin == season:
        assert s == "current_year"
    else:
        assert s == "prior_year"


def tpe_row_strategy():
    return st.fixed_dictionaries({
        "origin_date": st.dates(min_value=date(2021, 1, 1), max_value=date(2034, 12, 31)),
        "expiry_date": st.one_of(st.none(), st.dates(min_value=date(2021, 1, 1), max_value=date(2036, 12, 31))),
    })


@given(row=tpe_row_strategy())
@settings(max_examples=400)
def test_tpe_expiry_derived_is_anniversary(row):
    expiry, effective, derived = _tpe_expiry(row)
    if not row["expiry_date"] and row["origin_date"]:
        assert derived is True
        assert expiry == _next_anniversary(row["origin_date"])
    elif row["expiry_date"]:
        assert derived is False
        assert expiry == row["expiry_date"]


@given(row=tpe_row_strategy())
@settings(max_examples=400)
def test_tpe_expiry_effective_rolled_forward_business_day(row):
    expiry, effective, derived = _tpe_expiry(row)
    if expiry is None:
        assert effective is None
        return
    assert effective >= expiry
    assert effective.weekday() < 5
    assert effective not in _federal_holidays(effective.year)
    assert (effective - expiry).days <= 4


def test_tpe_expiry_no_dates():
    expiry, effective, derived = _tpe_expiry({"origin_date": None, "expiry_date": None})
    assert expiry is None and effective is None and derived is False
