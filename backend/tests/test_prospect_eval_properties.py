import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.league.pick_protections import resolve_conveyance
from shared.tools.league.prospects import _height_in, _norm


@given(feet=st.integers(min_value=5, max_value=7),
       inches=st.integers(min_value=0, max_value=11))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_height_inches_exact_conversion(feet, inches):
    for sep in ("'", "-", " "):
        parsed = _height_in(f"{feet}{sep}{inches}")
        assert parsed == feet * 12 + inches


@given(feet=st.integers(min_value=5, max_value=7),
       inches=st.integers(min_value=0, max_value=11),
       fraction=st.floats(min_value=0.0, max_value=0.99, allow_nan=False))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_height_fractional_inches(feet, inches, fraction):
    value = round(inches + fraction, 2)
    parsed = _height_in(f"{feet}'{value}")
    assert parsed is not None
    assert abs(parsed - (feet * 12 + value)) < 0.01


@given(text=st.text(max_size=30))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_height_never_raises_and_sane_range(text):
    parsed = _height_in(text)
    if parsed is not None:
        import math
        assert math.isfinite(parsed)


def test_height_non_height_strings_rejected():
    assert _height_in("six-eleven") is None
    assert _height_in("") is None
    assert _height_in(None) is None
    assert _height_in("abc") is None


def test_height_numeric_string_passthrough():
    assert _height_in("75") == 75.0
    assert _height_in("81.25") == 81.25


@given(text=st.text(max_size=60))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_norm_idempotent_and_lowercase(text):
    once = _norm(text)
    assert once == _norm(once)
    assert once == once.lower()
    assert once == once.strip()


def test_norm_strips_accents_and_combining():
    assert _norm("Miloš") == "milos"
    assert " " not in _norm("  padded  ")


@given(years=st.lists(st.integers(min_value=2025, max_value=2032),
                      min_size=1, max_size=4, unique=True))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_conveyance_years_walked_consistent_units(years):
    years = sorted(years)
    chain = [{"draft_year": y, "protection": "top-1 protected"} for y in years]
    positions = {y: 1 for y in years}
    outcome = resolve_conveyance(chain, positions)
    first, last = years[0], years[-1]
    assert outcome["outcome"] in ("conveys", "extinguished", "unresolved")
    assert 0 <= outcome["years_walked"] <= last - first


def test_conveyance_extinguished_walked_is_year_difference():
    chain = [{"draft_year": 2026, "protection": "top-1 protected"},
             {"draft_year": 2027, "protection": "top-1 protected"},
             {"draft_year": 2028, "protection": "unprotected"}]
    outcome = resolve_conveyance(chain, {2026: 1, 2027: 1, 2028: 5})
    assert outcome["outcome"] == "conveys"
    assert outcome["years_walked"] == 2
    outcome2 = resolve_conveyance(chain[:2], {2026: 1, 2027: 1})
    assert outcome2["outcome"] == "extinguished"
    assert outcome2["years_walked"] == 1


@given(pos=st.integers(min_value=1, max_value=60))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_conveyance_unprotected_chain_conveys_first_year(pos):
    chain = [{"draft_year": 2027, "protection": ""}]
    outcome = resolve_conveyance(chain, {2027: pos})
    assert outcome["outcome"] == "conveys"
    assert outcome["year"] == 2027
    assert outcome["years_walked"] == 0
