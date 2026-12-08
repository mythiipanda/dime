import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import (
    allowed_incoming,
    hard_cap_consequences,
    outgoing_needed,
    validate_allowed_incoming_witness,
    validate_hard_cap_witness,
    validate_outgoing_needed_witness,
    witness_hard_cap_aprons,
)
from shared.sources.cba_article_vii import cba_cap_lines

LINES = cba_cap_lines("2026-27")
salary = st.integers(min_value=1, max_value=60_000_000)
room = st.one_of(st.just(0), st.integers(min_value=1, max_value=40_000_000))


@given(outgoing=salary, over=st.booleans(), cap_room=room)
@settings(max_examples=250, deadline=None, derandomize=True)
def test_allowed_incoming_witness_validates_solver_output(outgoing, over, cap_room):
    allowed, _ = allowed_incoming(outgoing, over, cap_room, season="2026-27")
    assert validate_allowed_incoming_witness(
        outgoing, over, allowed, cap_room, season="2026-27") == []


@given(outgoing=salary, over=st.booleans(), cap_room=room,
       delta=st.integers(min_value=1, max_value=5_000_000))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_allowed_incoming_witness_rejects_inflated_claim(outgoing, over, cap_room, delta):
    allowed, _ = allowed_incoming(outgoing, over, cap_room, season="2026-27")
    violations = validate_allowed_incoming_witness(
        outgoing, over, allowed + delta, cap_room, season="2026-27")
    assert violations


@given(outgoing=salary, over=st.booleans(), cap_room=room,
       delta=st.integers(min_value=1, max_value=5_000_000))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_allowed_incoming_witness_rejects_deflated_claim(outgoing, over, cap_room, delta):
    allowed, _ = allowed_incoming(outgoing, over, cap_room, season="2026-27")
    if allowed - delta < 0:
        return
    violations = validate_allowed_incoming_witness(
        outgoing, over, allowed - delta, cap_room, season="2026-27")
    assert violations


@given(outgoing=salary, cap_room=room)
@settings(max_examples=150, deadline=None, derandomize=True)
def test_allowed_incoming_witness_rejects_apron_flag_mutation(outgoing, cap_room):
    allowed_apron, _ = allowed_incoming(outgoing, True, cap_room, season="2026-27")
    violations = validate_allowed_incoming_witness(
        outgoing, False, allowed_apron, cap_room, season="2026-27")
    exact_boundary = allowed_incoming(outgoing, False, cap_room, season="2026-27")[0]
    if allowed_apron != exact_boundary:
        assert violations


@given(incoming=salary, over=st.booleans(), cap_room=room)
@settings(max_examples=250, deadline=None, derandomize=True)
def test_outgoing_needed_witness_validates_solver_output(incoming, over, cap_room):
    needed = outgoing_needed(incoming, over, cap_room, season="2026-27")
    assert validate_outgoing_needed_witness(
        incoming, over, needed, cap_room, season="2026-27") == []


@given(incoming=salary, over=st.booleans(), cap_room=room,
       delta=st.integers(min_value=1, max_value=10_000_000))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_outgoing_needed_witness_rejects_inflated_claim(incoming, over, cap_room, delta):
    needed = outgoing_needed(incoming, over, cap_room, season="2026-27")
    violations = validate_outgoing_needed_witness(
        incoming, over, needed + delta, cap_room, season="2026-27")
    assert violations


@given(incoming=salary, over=st.booleans(), cap_room=room,
       delta=st.integers(min_value=1, max_value=10_000_000))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_outgoing_needed_witness_rejects_deflated_claim(incoming, over, cap_room, delta):
    needed = outgoing_needed(incoming, over, cap_room, season="2026-27")
    if needed <= 0:
        return
    violations = validate_outgoing_needed_witness(
        incoming, over, max(0, needed - delta), cap_room, season="2026-27")
    assert violations


@given(incoming=st.integers(min_value=1_000, max_value=60_000_000),
       percent=st.sampled_from([100, 110]))
@settings(max_examples=120, deadline=None, derandomize=True)
def test_outgoing_needed_witness_apron_percent_variants(incoming, percent):
    needed = outgoing_needed(incoming, True, 0, season="2026-27",
                             apron_match_percent=percent)
    assert validate_outgoing_needed_witness(
        incoming, True, needed, 0, season="2026-27",
        apron_match_percent=percent) == []
    if percent == 100:
        violations = validate_outgoing_needed_witness(
            incoming, True, needed, 0, season="2026-27",
            apron_match_percent=110)
        assert violations


def test_zero_incoming_requires_zero_needed_witness():
    assert validate_outgoing_needed_witness(0, False, 0, season="2026-27") == []
    assert validate_outgoing_needed_witness(0, False, 5, season="2026-27")
    assert validate_outgoing_needed_witness(-100, True, 1, season="2026-27")


def test_zero_outgoing_zero_room_requires_zero_allowed_witness():
    assert validate_allowed_incoming_witness(0, False, 0, season="2026-27") == []
    assert validate_allowed_incoming_witness(0, False, 1, season="2026-27")
    assert validate_allowed_incoming_witness(0, True, 0, 5_000_000,
                                             season="2026-27") == []


@given(payroll=st.integers(min_value=100_000_000, max_value=280_000_000),
       aggregates=st.booleans(), cash=st.integers(min_value=0, max_value=9_000_000),
       prior_tpe=st.booleans(), snt_tpe=st.booleans(),
       receiver=st.booleans(), expanded=st.booleans())
@settings(max_examples=250, deadline=None, derandomize=True)
def test_hard_cap_witness_validates_solver_output(payroll, aggregates, cash,
                                                  prior_tpe, snt_tpe, receiver,
                                                  expanded):
    triggers = {"aggregates": aggregates, "cash_out": cash,
                "prior_tpe": prior_tpe, "snt_tpe": snt_tpe,
                "is_snt_receiver": receiver, "expanded_matching": expanded}
    result = hard_cap_consequences("TST", payroll, lines=LINES, **triggers)
    assert validate_hard_cap_witness(payroll, result, lines=LINES, **triggers) == []


@given(payroll=st.integers(min_value=100_000_000, max_value=280_000_000),
       expanded=st.booleans())
@settings(max_examples=120, deadline=None, derandomize=True)
def test_hard_cap_witness_rejects_trigger_mutation(payroll, expanded):
    result = hard_cap_consequences("TST", payroll, lines=LINES,
                                   expanded_matching=expanded)
    violations = validate_hard_cap_witness(
        payroll, result, lines=LINES, expanded_matching=not expanded)
    assert violations


@given(payroll=st.integers(min_value=100_000_000, max_value=280_000_000))
@settings(max_examples=120, deadline=None, derandomize=True)
def test_hard_cap_witness_rejects_payroll_mutation(payroll):
    result = hard_cap_consequences("TST", payroll, lines=LINES,
                                   expanded_matching=True)
    violations = validate_hard_cap_witness(
        payroll + 20_000_000, result, lines=LINES, expanded_matching=True)
    crossed = ((payroll <= LINES["apron1"])
               != (payroll + 20_000_000 <= LINES["apron1"]))
    assert bool(violations) == crossed


def test_hard_cap_witness_rejects_violation_list_mutation():
    payroll = LINES["apron1"] + 1
    result = hard_cap_consequences("TST", payroll, lines=LINES,
                                   expanded_matching=True)
    assert result["violations"] == ["first apron"]
    mutated = dict(result, violations=[])
    assert validate_hard_cap_witness(
        payroll, mutated, lines=LINES, expanded_matching=True)
    mutated_extra = dict(result, violations=["first apron", "second apron"])
    assert validate_hard_cap_witness(
        payroll, mutated_extra, lines=LINES, expanded_matching=True)


def test_hard_cap_witness_rejects_joined_string_mutation():
    result = hard_cap_consequences("TST", 100_000_000, lines=LINES,
                                   expanded_matching=True, used_tmle=True)
    mutated = dict(result, hard_cap="first apron")
    assert validate_hard_cap_witness(
        100_000_000, mutated, lines=LINES,
        expanded_matching=True, used_tmle=True)


def test_witness_hard_cap_aprons_trigger_mapping():
    assert witness_hard_cap_aprons(aggregates=True) == ["second apron"]
    assert witness_hard_cap_aprons(cash_out=1) == ["second apron"]
    assert witness_hard_cap_aprons(prior_tpe=True) == ["first apron"]
    assert witness_hard_cap_aprons(is_snt_receiver=True) == ["first apron"]
    assert witness_hard_cap_aprons(expanded_matching=True) == ["first apron"]
    assert witness_hard_cap_aprons(used_tmle=True) == ["second apron"]
    assert witness_hard_cap_aprons(used_ntmle=True) == ["first apron"]
    assert witness_hard_cap_aprons(used_bae=True) == ["first apron"]
    both = witness_hard_cap_aprons(expanded_matching=True, aggregates=True)
    assert sorted(both) == ["first apron", "second apron"]
