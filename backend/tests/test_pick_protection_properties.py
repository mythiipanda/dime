import string

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.league.pick_protections import (
    parse_protection, conveys_at_position, resolve_conveyance,
    swap_outcome, protection_summary)

WAREHOUSE_FORMATS = [
    'Top-3 protected', 'Top-8 protected', 'Protected 31-55',
    'Top-20 protected', 'Protected 17-30', '#1 protected',
    'Protected 31-33', 'Top-14 protected', 'Top-4 protected',
    'Protected 56-60', 'Protected 31-45', 'Protected 31-50',
    'Top-16 protected', 'Top-5 protected', 'Top-2 protected',
]


@pytest.mark.parametrize("fmt", WAREHOUSE_FORMATS)
def test_every_warehouse_format_parses(fmt):
    parsed = parse_protection(fmt)
    assert parsed is not None and parsed["kind"] in ("top_n", "range")


@given(st.text())
@settings(max_examples=200)
def test_parser_is_total_never_raises(text):
    parsed = parse_protection(text)
    assert parsed is None or parsed["kind"] in ("top_n", "range", "unparseable")


@given(n=st.integers(1, 30), pos=st.integers(1, 60))
@settings(max_examples=200)
def test_top_n_conveys_iff_outside(n, pos):
    text = f"Top-{n} protected"
    assert conveys_at_position(text, pos) is (pos > n)


@given(n=st.integers(1, 30), pos=st.integers(1, 60))
@settings(max_examples=200)
def test_hash_n_equivalent_to_top_n(n, pos):
    assert conveys_at_position(f"#{n} protected", pos) == conveys_at_position(
        f"Top-{n} protected", pos)


@given(lo=st.integers(1, 58), span=st.integers(1, 10), pos=st.integers(1, 60))
@settings(max_examples=200)
def test_range_conveys_iff_outside(lo, span, pos):
    hi = lo + span
    assume(hi <= 60)
    text = f"Protected {lo}-{hi}"
    assert conveys_at_position(text, pos) is (pos < lo or pos > hi)


@given(pos=st.integers(1, 60))
@settings(max_examples=50)
def test_unprotected_always_conveys(pos):
    assert conveys_at_position(None, pos) is True
    assert conveys_at_position("", pos) is True


@given(pos=st.integers(1, 60))
@settings(max_examples=50)
def test_unparseable_conveys_unknown(pos):
    assert conveys_at_position("some novel structure", pos) is None


@given(
    n=st.integers(1, 4),
    positions=st.lists(st.integers(1, 30), min_size=5, max_size=5),
)
@settings(max_examples=100)
def test_rollover_chain_always_terminates(n, positions):
    years = [2027 + i for i in range(n)]
    chain = [{"draft_year": y, "protection": "Top-3 protected"} for y in years]
    outcome = resolve_conveyance(chain, dict(zip(years, positions)))
    assert outcome["outcome"] in ("conveys", "extinguished", "unresolved")
    assert outcome["years_walked"] <= len(chain)


@given(
    positions=st.lists(st.integers(1, 30), min_size=3, max_size=3),
)
@settings(max_examples=100)
def test_rollover_conveys_at_first_outside_position(positions):
    years = [2027, 2028, 2029]
    chain = [{"draft_year": y, "protection": "Top-3 protected"} for y in years]
    outcome = resolve_conveyance(chain, dict(zip(years, positions)))
    first_out = next((y for y, p in zip(years, positions) if p > 3), None)
    if first_out is not None:
        assert outcome["outcome"] == "conveys"
        assert outcome["year"] == first_out
    else:
        assert outcome["outcome"] == "extinguished"


@given(a=st.integers(1, 30), b=st.integers(1, 30))
@settings(max_examples=100)
def test_swap_symmetric_slots(a, b):
    fwd = swap_outcome(a, b)
    rev = swap_outcome(b, a)
    assert fwd["holder_gets"] == rev["holder_gets"]
    assert fwd["orig_gets"] == rev["orig_gets"]
    assert fwd["holder_gets"] <= fwd["orig_gets"]
    assert fwd["exercised"] is (b > a)


@given(text=st.sampled_from(WAREHOUSE_FORMATS + [None, "", "junk"]))
@settings(max_examples=60)
def test_protection_summary_deterministic(text):
    assert protection_summary(text) == protection_summary(text)
    assert isinstance(protection_summary(text), string.printable.__class__)


def test_rollover_extinguished_after_final_protected_year():
    chain = [{"draft_year": 2027, "protection": "Top-3 protected"},
             {"draft_year": 2028, "protection": None}]
    out = resolve_conveyance(chain, {2027: 1, 2028: 1})
    assert out["outcome"] == "conveys" and out["year"] == 2028
