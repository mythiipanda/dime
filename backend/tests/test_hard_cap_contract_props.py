import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fractions import Fraction

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, assume, strategies as st

from shared.tools.cap_rules import (
    EXPANDED_TPE_CUSHION_BY_SEASON,
    _nearest_thousand,
    active_hard_cap_failure,
    allowed_incoming,
    expanded_tpe_cushion,
    hard_cap_consequences,
)

money = st.integers(min_value=0, max_value=400_000_000)


def _lines(cap=140_000_000, tax=170_000_000, a1=180_000_000, a2=190_000_000):
    return {"cap": cap, "tax": tax, "apron1": a1, "apron2": a2}


@given(amount=st.integers(min_value=0, max_value=10**12))
@settings(max_examples=200, derandomize=True, deadline=None)
def test_nearest_thousand_output_is_multiple_of_thousand(amount):
    out = _nearest_thousand(Fraction(amount))
    assert out % 1000 == 0
    assert abs(out - amount) <= 500


@given(thousands=st.integers(min_value=0, max_value=10**8),
       remainder=st.integers(min_value=0, max_value=999))
@settings(max_examples=200, derandomize=True, deadline=None)
def test_nearest_thousand_rounding_direction(thousands, remainder):
    amount = Fraction(thousands * 1000 + remainder)
    out = _nearest_thousand(amount)
    if remainder < 500:
        assert out == thousands * 1000
    else:
        assert out == (thousands + 1) * 1000


def test_nearest_thousand_contract_half_rounds_up():
    assert _nearest_thousand(Fraction(9_096_500)) == 9_097_000
    assert _nearest_thousand(Fraction(9_096_499)) == 9_096_000
    assert _nearest_thousand(Fraction(9_096_000)) == 9_096_000
    assert _nearest_thousand(Fraction(0)) == 0


@pytest.mark.parametrize("season,cushion", sorted(EXPANDED_TPE_CUSHION_BY_SEASON.items()))
def test_cushion_exact_season_constants_hold(season, cushion):
    assert expanded_tpe_cushion(season) == cushion
    assert expanded_tpe_cushion(season, {"cap": 999_999_999}) == cushion


@given(cap=st.integers(min_value=100_000_000, max_value=300_000_000))
@settings(max_examples=100, derandomize=True, deadline=None)
def test_cushion_scaling_rounds_to_thousands_for_future_seasons(cap):
    out = expanded_tpe_cushion("2035-36", {"cap": cap})
    assert out % 1000 == 0
    assert out > 0


@given(ca=st.integers(min_value=100_000_000, max_value=300_000_000),
       cb=st.integers(min_value=100_000_000, max_value=300_000_000))
@settings(max_examples=100, derandomize=True, deadline=None)
def test_cushion_scaling_monotonic_in_cap(ca, cb):
    assume(ca != cb)
    lo, hi = min(ca, cb), max(ca, cb)
    assert expanded_tpe_cushion("2035-36", {"cap": lo}) <= \
        expanded_tpe_cushion("2035-36", {"cap": hi})


@pytest.mark.parametrize("season", ["2022-23", "", "bogus", "2035-36"])
def test_cushion_raises_without_cap_line(season):
    with pytest.raises(ValueError):
        expanded_tpe_cushion(season)


@given(payroll=money)
@settings(max_examples=200, derandomize=True, deadline=None)
def test_hard_cap_violation_strictly_above_line(payroll):
    lines = _lines()
    out = hard_cap_consequences(
        "BOS", payroll, aggregates=True, lines=lines)
    violation = "second apron" in out["violations"]
    assert violation == (payroll > lines["apron2"])


@given(payroll=money)
@settings(max_examples=200, derandomize=True, deadline=None)
def test_expanded_matching_hard_cap_first_apron_strictness(payroll):
    lines = _lines()
    out = hard_cap_consequences(
        "BOS", payroll, expanded_matching=True, lines=lines)
    assert "first apron" in out["aprons"]
    violation = "first apron" in out["violations"]
    assert violation == (payroll > lines["apron1"])


@given(payroll=money, aggregates=st.booleans(), cash_out=money,
       expanded=st.booleans(), used_ntmle=st.booleans())
@settings(max_examples=200, derandomize=True, deadline=None)
def test_hard_cap_output_shape_invariants(payroll, aggregates, cash_out,
                                          expanded, used_ntmle):
    lines = _lines()
    out = hard_cap_consequences(
        "BOS", payroll, aggregates=aggregates, cash_out=cash_out,
        expanded_matching=expanded, used_ntmle=used_ntmle, lines=lines)
    assert out["hard_cap"] == "+".join(out["aprons"])
    assert len(set(out["aprons"])) == len(out["aprons"])
    assert set(out["violations"]).issubset(set(out["aprons"]))
    for apron in out["violations"]:
        assert out["causes"][apron], f"violation {apron} without cause"
    assert len(out["issues"]) == len(set(out["violations"]))
    for issue in out["issues"]:
        assert "prohibited" in issue
        assert "$" in issue


@given(payroll=money)
@settings(max_examples=100, derandomize=True, deadline=None)
def test_no_triggers_no_aprons_no_violations(payroll):
    out = hard_cap_consequences("BOS", payroll, lines=_lines())
    assert out["aprons"] == []
    assert out["violations"] == []
    assert out["issues"] == []
    assert out["hard_cap"] == ""


def test_contract_aggregation_hard_caps_at_second_apron():
    lines = _lines()
    at_line = hard_cap_consequences(
        "BOS", lines["apron2"], aggregates=True, lines=lines)
    assert at_line["violations"] == []
    assert at_line["issues"] == []
    one_over = hard_cap_consequences(
        "BOS", lines["apron2"] + 1, aggregates=True, lines=lines)
    assert one_over["violations"] == ["second apron"]
    assert len(one_over["issues"]) == 1
    assert "aggregation" in one_over["causes"]["second apron"]
    assert "second apron" in one_over["issues"][0]
    assert "BOS" in one_over["issues"][0]


def test_contract_sending_cash_hard_caps_at_second_apron():
    lines = _lines()
    out = hard_cap_consequences(
        "MIA", lines["apron2"] + 1, cash_out=1, lines=lines)
    assert "second apron" in out["violations"]
    assert "sending cash" in out["causes"]["second apron"]
    free = hard_cap_consequences(
        "MIA", lines["apron2"] + 1, cash_out=0, lines=lines)
    assert free["violations"] == []


def test_contract_snt_receiver_hard_caps_at_first_apron():
    lines = _lines()
    out = hard_cap_consequences(
        "LAL", lines["apron1"] + 1, is_snt_receiver=True, lines=lines)
    assert out["violations"] == ["first apron"]
    assert "the sign-and-trade" in out["causes"]["first apron"]
    under = hard_cap_consequences(
        "LAL", lines["apron1"], is_snt_receiver=True, lines=lines)
    assert under["violations"] == []


def test_contract_first_apron_violation_even_within_second_apron_room():
    lines = _lines()
    payroll = lines["apron1"] + 1
    assert payroll <= lines["apron2"]
    out = hard_cap_consequences(
        "BOS", payroll, used_ntmle=True, lines=lines)
    assert out["violations"] == ["first apron"]
    assert "second apron" not in out["violations"]


def test_contract_second_apron_violation_reported_before_first():
    lines = _lines()
    out = hard_cap_consequences(
        "BOS", lines["apron2"] + 1, aggregates=True, expanded_matching=True,
        lines=lines)
    assert sorted(out["violations"]) == ["first apron", "second apron"]
    assert "second apron" in out["issues"][0]
    assert "first apron" in out["issues"][1]


@given(payroll=money)
@settings(max_examples=200, derandomize=True, deadline=None)
def test_active_hard_cap_failure_strictly_above_line(payroll):
    lines = _lines()
    first = active_hard_cap_failure(payroll, ["first apron"], lines)
    if payroll > lines["apron1"]:
        assert "first apron" in first
    else:
        assert first == ""
    second = active_hard_cap_failure(payroll, ["second apron"], lines)
    if payroll > lines["apron2"]:
        assert "second apron" in second
    else:
        assert second == ""


@given(payroll=money)
@settings(max_examples=100, derandomize=True, deadline=None)
def test_active_hard_cap_failure_empty_when_inactive(payroll):
    assert active_hard_cap_failure(payroll, [], _lines()) == ""
    assert active_hard_cap_failure(payroll, None, _lines()) == ""


def test_active_hard_cap_failure_includes_amounts_and_transaction():
    lines = _lines()
    msg = active_hard_cap_failure(
        lines["apron1"] + 1, ["first apron"], lines, transaction="signing")
    assert "post-signing" in msg
    assert f"{lines['apron1']:,}" in msg


@given(outgoing=st.integers(min_value=1, max_value=70_000_000))
@settings(max_examples=200, derandomize=True, deadline=None)
def test_apron_hundred_percent_takeback_is_exactly_outgoing(outgoing):
    allowed, rule = allowed_incoming(
        outgoing, True, season="2026-27", apron_match_percent=100)
    assert allowed == outgoing
    assert "100%" in rule


@given(outgoing=st.integers(min_value=1, max_value=70_000_000))
@settings(max_examples=200, derandomize=True, deadline=None)
def test_transitional_hundred_ten_percent_takeback_scales(outgoing):
    allowed, rule = allowed_incoming(
        outgoing, True, season="2026-27", apron_match_percent=110)
    assert allowed == outgoing * 110 // 100
    assert "110%" in rule
    assert "transitional" in rule


def test_contract_matching_tie_is_legal_at_exact_limit():
    lines = _lines()
    out = hard_cap_consequences("BOS", 190_000_000, aggregates=True, lines=lines)
    assert out["violations"] == []
    allowed, _ = allowed_incoming(20_000_000, True, season="2026-27")
    assert allowed == 20_000_000
