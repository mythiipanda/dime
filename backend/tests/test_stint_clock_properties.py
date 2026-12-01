import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.stints import _floor, _sides, clock_text, elapsed_sec, period_base

PERIOD_SEC = 720.0
OT_SEC = 300.0


@given(period=st.integers(min_value=1, max_value=12),
       sec=st.floats(min_value=0, max_value=720, allow_nan=False))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_elapsed_sec_finite_and_nonnegative(period, sec):
    out = elapsed_sec(period, sec)
    assert out >= -0.001
    assert out == elapsed_sec(period, sec)


@given(period=st.integers(min_value=1, max_value=10),
       secs=st.lists(st.floats(min_value=0, max_value=720, allow_nan=False),
                     min_size=2, max_size=2, unique=True))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_elapsed_monotone_decreasing_in_remaining(period, secs):
    lo, hi = sorted(secs)
    assert elapsed_sec(period, lo) >= elapsed_sec(period, hi)


@given(extra_ot=st.integers(min_value=0, max_value=4))
@settings(max_examples=50, deadline=None, derandomize=True)
def test_period_boundary_continuity(extra_ot):
    end_p4 = elapsed_sec(4, 0.0)
    start_p5 = elapsed_sec(5, OT_SEC)
    assert abs(end_p4 - start_p5) < 0.001
    end_reg_p1 = elapsed_sec(1, 0.0)
    start_p2 = elapsed_sec(2, PERIOD_SEC)
    assert abs(end_reg_p1 - start_p2) < 0.001
    ot = 5 + extra_ot
    end_ot = elapsed_sec(ot, 0.0)
    start_next = elapsed_sec(ot + 1, OT_SEC)
    assert abs(end_ot - start_next) < 0.001


@given(period=st.integers(min_value=1, max_value=12),
       sec=st.floats(min_value=-10, max_value=800, allow_nan=False))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_clock_text_format_and_clamps(period, sec):
    out = clock_text(period, sec)
    assert ":" in out
    mins, secs_part = out.split(":")
    assert 0 <= int(secs_part) <= 59
    assert int(mins) >= 0
    assert int(mins) * 60 + int(secs_part) <= int(period_base(period))


def test_clock_text_negative_clamps_to_zero():
    assert clock_text(1, -5) == "0:00"


def test_clock_text_over_cap_clamps_to_period_base():
    assert clock_text(1, 999) == "12:00"
    assert clock_text(5, 999) == "5:00"


@given(ids=st.lists(st.integers(min_value=1, max_value=10**9), min_size=5, max_size=5))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_floor_exactly_five_unique_or_none(ids):
    out = _floor(ids)
    if len(set(ids)) == 5:
        assert out is not None
        assert tuple(sorted(out)) == out
        assert set(out) == set(ids)
    else:
        assert out is None


@given(ids=st.lists(st.one_of(st.integers(), st.text(max_size=6), st.none()),
                    min_size=5, max_size=5))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_floor_never_raises_on_type_junk(ids):
    out = _floor(ids)
    if out is not None:
        assert len(out) == 5


def test_sides_home_away_assignment():
    row = {"off": (1, 2, 3, 4, 5), "deff": (6, 7, 8, 9, 10), "offense": 100}
    home, away = 100, 200
    assert _sides(row, home, away) == ((1, 2, 3, 4, 5), (6, 7, 8, 9, 10))
    row2 = dict(row, offense=200)
    assert _sides(row2, home, away) == ((6, 7, 8, 9, 10), (1, 2, 3, 4, 5))
    row3 = dict(row, offense=999)
    assert _sides(row3, home, away) is None
    row4 = dict(row, off=None)
    assert _sides(row4, home, away) is None


@given(period=st.integers(min_value=1, max_value=12))
@settings(max_examples=50, deadline=None, derandomize=True)
def test_period_base_ot_shortened(period):
    base = period_base(period)
    if period >= 5:
        assert base == OT_SEC
    else:
        assert base == PERIOD_SEC
