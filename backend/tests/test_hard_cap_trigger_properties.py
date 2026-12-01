import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import active_hard_cap_failure, hard_cap_consequences

payroll = st.integers(min_value=0, max_value=400_000_000)
LINES = {"cap": 140_000_000, "tax": 170_000_000, "apron1": 180_000_000, "apron2": 190_000_000}

triggers = st.fixed_dictionaries({}, optional={
    "aggregates": st.booleans(), "cash_out": st.integers(min_value=0, max_value=8_000_000),
    "prior_tpe": st.booleans(), "snt_tpe": st.booleans(),
    "is_snt_receiver": st.booleans(), "expanded_matching": st.booleans(),
    "used_ntmle": st.booleans(), "used_bae": st.booleans(), "used_tmle": st.booleans(),
    "signed_high_salary_waived_player": st.booleans()})

FIRST_APRON_CAUSES = {"the prior-year traded player exception", "expanded salary matching",
                      "the non-taxpayer mid-level exception", "the bi-annual exception",
                      "the high-salary waived-player signing"}
SECOND_APRON_CAUSES = {"aggregation", "sending cash", "a sign-and-trade generated exception",
                       "the taxpayer mid-level exception"}


@given(amount=payroll, flags=triggers)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_violations_iff_payroll_strictly_over_line(amount, flags):
    result = hard_cap_consequences("BOS", amount, lines=LINES, **flags)
    for apron in result["aprons"]:
        line = LINES["apron1" if apron == "first apron" else "apron2"]
        violated = amount > line
        assert (apron in result["violations"]) == violated


@given(amount=payroll, flags=triggers)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_violations_subset_of_aprons_and_issues_match(amount, flags):
    result = hard_cap_consequences("BOS", amount, lines=LINES, **flags)
    assert set(result["violations"]) <= set(result["aprons"])
    assert bool(result["issues"]) == bool(result["violations"])
    assert len(result["aprons"]) == len(set(result["aprons"]))


@given(amount=payroll)
@settings(max_examples=100, deadline=None, derandomize=True)
def test_no_triggers_never_violates(amount):
    result = hard_cap_consequences("BOS", amount, lines=LINES)
    assert result["aprons"] == []
    assert result["violations"] == []
    assert result["issues"] == []


@given(amount=payroll)
@settings(max_examples=150, deadline=None, derandomize=True)
def test_cause_apron_assignment_never_crossed(amount):
    result = hard_cap_consequences(
        "BOS", amount, lines=LINES,
        aggregates=True, cash_out=100, prior_tpe=True, snt_tpe=True,
        expanded_matching=True, used_ntmle=True, used_bae=True, used_tmle=True,
        signed_high_salary_waived_player=True)
    first = set(result["causes"].get("first apron", []))
    second = set(result["causes"].get("second apron", []))
    assert first <= FIRST_APRON_CAUSES | {"the sign-and-trade"}
    assert second <= SECOND_APRON_CAUSES | {"the sign-and-trade"}
    assert "the non-taxpayer mid-level exception" in first
    assert "the bi-annual exception" in first
    assert "the taxpayer mid-level exception" in second
    assert "aggregation" in second
    assert not (first & SECOND_APRON_CAUSES - {"the sign-and-trade"})
    assert not (second & FIRST_APRON_CAUSES - {"the sign-and-trade"})


@given(amount=payroll, flags=triggers)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_hard_cap_string_consistent_with_aprons(amount, flags):
    result = hard_cap_consequences("BOS", amount, lines=LINES, **flags)
    assert result["hard_cap"] == "+".join(result["aprons"])


@given(delta=st.integers(min_value=0, max_value=3_000_000))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_exactly_at_line_is_not_a_violation(delta):
    for key, apron in (("apron1", "first apron"), ("apron2", "second apron")):
        lines = dict(LINES)
        at = lines[key]
        flags = {"used_tmle": True} if apron == "second apron" else {"used_ntmle": True}
        result = hard_cap_consequences("BOS", at, lines=lines, **flags)
        assert result["violations"] == []
        over = hard_cap_consequences("BOS", at + 1, lines=lines, **flags)
        assert apron in over["violations"]


@given(amount=payroll)
@settings(max_examples=150, deadline=None, derandomize=True)
def test_active_hard_cap_failure_honest(amount):
    both = active_hard_cap_failure(amount, ["first apron", "second apron"], LINES)
    first_only = active_hard_cap_failure(amount, ["first apron"], LINES)
    none = active_hard_cap_failure(amount, [], LINES)
    assert none == ""
    over1 = amount > LINES["apron1"]
    over2 = amount > LINES["apron2"]
    assert bool(first_only) == over1
    assert bool(both) == (over1 or over2)
    if both:
        assert "$" in both and "exceeds" in both


@given(amount=payroll)
@settings(max_examples=100, deadline=None, derandomize=True)
def test_first_apron_checked_even_when_second_also_active(amount):
    if amount > LINES["apron1"]:
        msg = active_hard_cap_failure(amount, ["first apron", "second apron"], LINES)
        assert "first apron" in msg
