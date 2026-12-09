from itertools import permutations, product

from shared.tools.cap_rules import CAP, active_hard_cap_failure, hard_cap_consequences
from shared.tools.hard_cap_fsm import (
    HARD_CAP_EVENTS,
    HARD_CAP_STATES,
    HARD_CAP_TRANSITIONS,
    evaluate_hard_cap_transition,
    hard_cap_event,
    hard_cap_state,
    merge_hard_cap_aprons,
)
from shared.tools.signing_rules import validate_signing

LINES = {"cap": 140_000_000, "tax": 170_000_000,
         "apron1": 180_000_000, "apron2": 190_000_000}
FIRST = "first apron"
SECOND = "second apron"


def active_cases():
    yield []
    for apron in (FIRST, SECOND):
        yield [apron]
    for perm in permutations((FIRST, SECOND)):
        yield list(perm)


def trigger_cases():
    return [[], [FIRST], [SECOND], [FIRST, SECOND], [SECOND, FIRST]]


def payroll_cases(lines=LINES):
    a1 = lines["apron1"]
    a2 = lines["apron2"]
    return [0, a1 - 1, a1, a1 + 1, a2 - 1, a2, a2 + 1]


def expected_transition(active, triggered, payroll, lines=LINES):
    over = {FIRST: payroll > lines["apron1"], SECOND: payroll > lines["apron2"]}
    active_violations = [apron for apron in (FIRST, SECOND)
                         if apron in active and over[apron]]
    trigger_violations = [apron for apron in (FIRST, SECOND)
                          if apron in triggered and over[apron]]
    legal = not active_violations and not trigger_violations
    after = list(active)
    activated = []
    if legal:
        for apron in triggered:
            if apron not in after:
                after.append(apron)
                activated.append(apron)
    return {
        "legal": legal,
        "active_violations": active_violations,
        "trigger_violations": trigger_violations,
        "activated": activated,
        "after": after,
    }


def test_fsm_shape_is_exact_and_transition_count_is_pinned():
    assert HARD_CAP_STATES == (
        "uncapped", "first_apron", "second_apron", "first_and_second_apron")
    assert HARD_CAP_EVENTS == (
        "none_within_both", "none_over_first_only", "none_over_second_only", "none_over_both",
        "first_within_both", "first_over_first_only", "first_over_second_only", "first_over_both",
        "second_within_both", "second_over_first_only", "second_over_second_only", "second_over_both",
        "both_within_both", "both_over_first_only", "both_over_second_only", "both_over_both")
    assert len(HARD_CAP_EVENTS) == 16
    assert len(HARD_CAP_TRANSITIONS) == 64
    keys = [(row.state_before, row.event) for row in HARD_CAP_TRANSITIONS]
    assert len(set(keys)) == 64
    assert set(keys) == set(product(HARD_CAP_STATES, HARD_CAP_EVENTS))


def transition_row(state, event):
    return next(row for row in HARD_CAP_TRANSITIONS
                if row.state_before == state and row.event == event)


def canonical_state(aprons):
    first = FIRST in aprons
    second = SECOND in aprons
    if first and second:
        return "first_and_second_apron"
    if first:
        return "first_apron"
    if second:
        return "second_apron"
    return "uncapped"


def test_every_materialized_transition_row_matches_specification():
    state_aprons = {
        "uncapped": (),
        "first_apron": (FIRST,),
        "second_apron": (SECOND,),
        "first_and_second_apron": (FIRST, SECOND),
    }
    trigger_aprons = {
        "none": (), "first": (FIRST,), "second": (SECOND,),
        "both": (FIRST, SECOND),
    }
    payroll_flags = {
        "within_both": (False, False),
        "over_first_only": (True, False),
        "over_second_only": (False, True),
        "over_both": (True, True),
    }
    checked = 0
    for row in HARD_CAP_TRANSITIONS:
        trigger_part, payroll_part = row.event.split("_", 1)
        active = state_aprons[row.state_before]
        triggered = trigger_aprons[trigger_part]
        over_first, over_second = payroll_flags[payroll_part]
        over = {FIRST: over_first, SECOND: over_second}
        active_violations = tuple(apron for apron in active if over[apron])
        trigger_violations = tuple(apron for apron in triggered if over[apron])
        legal = not active_violations and not trigger_violations
        activated = tuple(apron for apron in triggered if apron not in active) if legal else ()
        after = tuple(dict.fromkeys(active + activated)) if legal else active
        assert row.transaction_legal is legal
        assert row.activated_aprons == activated
        assert row.persistent_aprons == active
        assert row.active_violations == active_violations
        assert row.trigger_violations == trigger_violations
        assert row.state_after == canonical_state(after)
        checked += 1
    assert checked == 64


def test_exact_transition_rows_pin_trigger_illegal_persistence_and_composition():
    row = transition_row("uncapped", "first_within_both")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.active_violations, row.trigger_violations) == (
        "first_apron", True, (FIRST,), (), ())
    row = transition_row("uncapped", "first_over_first_only")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.active_violations, row.trigger_violations) == (
        "uncapped", False, (), (), (FIRST,))
    row = transition_row("first_apron", "none_within_both")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.persistent_aprons) == (
        "first_apron", True, (), (FIRST,))
    row = transition_row("first_apron", "none_over_first_only")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.active_violations, row.trigger_violations) == (
        "first_apron", False, (), (FIRST,), ())
    row = transition_row("first_apron", "second_within_both")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.persistent_aprons) == (
        "first_and_second_apron", True, (SECOND,), (FIRST,))
    row = transition_row("second_apron", "first_over_first_only")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.trigger_violations) == (
        "second_apron", False, (), (FIRST,))
    row = transition_row("uncapped", "none_over_both")
    assert (row.state_after, row.transaction_legal, row.activated_aprons,
            row.active_violations, row.trigger_violations) == (
        "uncapped", True, (), (), ())


def test_payroll_event_boundaries_are_strict_and_independent():
    a1 = LINES["apron1"]
    a2 = LINES["apron2"]
    assert hard_cap_event([], a1 - 1, LINES) == "none_within_both"
    assert hard_cap_event([], a1, LINES) == "none_within_both"
    assert hard_cap_event([], a1 + 1, LINES) == "none_over_first_only"
    assert hard_cap_event([], a2, LINES) == "none_over_first_only"
    assert hard_cap_event([], a2 + 1, LINES) == "none_over_both"
    inverted = {"apron1": 190_000_000, "apron2": 180_000_000}
    assert hard_cap_event([], 185_000_000, inverted) == "none_over_second_only"
    assert hard_cap_event([FIRST], a1 + 1, LINES) == "first_over_first_only"
    assert hard_cap_event([SECOND], a2 + 1, LINES) == "second_over_both"
    assert hard_cap_event([SECOND, FIRST], a2 + 1, LINES) == "both_over_both"
    assert hard_cap_event("first apron+second apron", a2 + 1, LINES) == "both_over_both"
    assert merge_hard_cap_aprons([SECOND], "first apron+second apron") == [SECOND, FIRST]


def test_single_transition_evaluation_matches_oracle_for_full_input_product():
    checked = 0
    for active in active_cases():
        for triggered in trigger_cases():
            for payroll in payroll_cases():
                out = evaluate_hard_cap_transition(active, triggered, payroll, LINES)
                expected = expected_transition(active, triggered, payroll)
                assert out["transaction_legal"] is expected["legal"]
                assert out["state_before"] == hard_cap_state(active)
                assert out["event"] == hard_cap_event(triggered, payroll, LINES)
                assert out["active_violations"] == expected["active_violations"]
                assert out["trigger_violations"] == expected["trigger_violations"]
                assert out["activated_aprons"] == expected["activated"]
                assert out["active_hard_caps_after"] == expected["after"]
                assert out["persistent_aprons"] == active
                assert out["active_hard_caps_before"] == active
                assert hard_cap_state(out["active_hard_caps_after"]) == out["state_after"]
                checked += 1
    assert checked == 175


def test_over_second_only_event_lane_matches_oracle_exhaustively():
    inverted = {"apron1": 190_000_000, "apron2": 180_000_000}
    checked = 0
    for active in active_cases():
        for triggered in trigger_cases():
            out = evaluate_hard_cap_transition(active, triggered, 185_000_000, inverted)
            expected = expected_transition(active, triggered, 185_000_000, inverted)
            assert out["event"].endswith("over_second_only")
            assert out["transaction_legal"] is expected["legal"]
            assert out["active_violations"] == expected["active_violations"]
            assert out["trigger_violations"] == expected["trigger_violations"]
            assert out["activated_aprons"] == expected["activated"]
            assert out["active_hard_caps_after"] == expected["after"]
            checked += 1
    assert checked == 25


def sequence_alphabet():
    triggers = [[], [FIRST], [SECOND], [FIRST, SECOND]]
    payrolls = [LINES["apron1"] - 1, LINES["apron1"], LINES["apron1"] + 1,
                LINES["apron2"], LINES["apron2"] + 1]
    return list(product(triggers, payrolls))


def test_three_step_sequence_composition_is_total_persistent_and_exact():
    alphabet = sequence_alphabet()
    assert len(alphabet) == 20
    sequences = list(product(alphabet, repeat=3))
    assert len(sequences) == 8000
    checked_transitions = 0
    for sequence in sequences:
        active = []
        for triggered, payroll in sequence:
            before = list(active)
            out = evaluate_hard_cap_transition(active, triggered, payroll, LINES)
            expected = expected_transition(before, triggered, payroll)
            assert out["transaction_legal"] is expected["legal"]
            assert out["active_hard_caps_after"] == expected["after"]
            assert set(before) <= set(out["active_hard_caps_after"])
            if out["transaction_legal"]:
                assert out["active_hard_caps_after"] == merge_hard_cap_aprons(before, triggered)
            else:
                assert out["active_hard_caps_after"] == before
                assert out["activated_aprons"] == []
            active = list(out["active_hard_caps_after"])
            assert hard_cap_state(active) == out["state_after"]
            checked_transitions += 1
    assert checked_transitions == 24_000


def test_every_trigger_composition_violation_matches_fsm_at_boundaries():
    flag_names = ("aggregates", "prior_tpe", "snt_tpe", "expanded_matching",
                  "used_ntmle", "used_bae", "used_tmle",
                  "signed_high_salary_waived_player", "is_snt_receiver")
    checked = 0
    for bits in product((False, True), repeat=len(flag_names)):
        flags = dict(zip(flag_names, bits))
        for cash in (0, 1):
            for receiver_apron in (FIRST, SECOND):
                for payroll in payroll_cases():
                    result = hard_cap_consequences(
                        "BOS", payroll, cash_out=cash,
                        snt_receiver_apron=receiver_apron, lines=LINES, **flags)
                    fsm = evaluate_hard_cap_transition(
                        [], result["aprons"], payroll, LINES)
                    expected = set(fsm["trigger_violations"])
                    assert set(result["violations"]) == expected
                    assert result["violations"] == [apron for apron in result["aprons"]
                                                    if apron in expected]
                    checked += 1
    assert checked == 14_336


def test_active_failure_matches_fsm_for_every_active_order_and_boundary():
    checked = 0
    for active in active_cases():
        for payroll in payroll_cases():
            failure = active_hard_cap_failure(payroll, active, LINES)
            fsm = evaluate_hard_cap_transition(active, [], payroll, LINES)
            assert bool(failure) is bool(fsm["active_violations"])
            if fsm["active_violations"]:
                assert fsm["active_violations"][0] in failure
            else:
                assert failure == ""
            checked += 1
    assert checked == 35


def test_validate_signing_uses_active_cap_persistence_regardless_of_mechanism():
    out = validate_signing(
        {"player": "Minimum Player", "amount": 1_357_763, "years": 1,
         "mechanism": "minimum", "years_of_service": 0},
        team="TST", payroll_before=CAP["apron1"],
        active_hard_caps=[FIRST])
    assert out["outcome"] == "illegal"
    assert "active first apron hard cap" in out["blocking_issues"][0]
    inactive = validate_signing(
        {"player": "Minimum Player", "amount": 1_357_763, "years": 1,
         "mechanism": "minimum", "years_of_service": 0},
        team="TST", payroll_before=CAP["apron1"], active_hard_caps=[])
    assert inactive["outcome"] == "legal_approximation"


def test_legacy_signing_sequence_composes_activation_persistence_and_illegal_trigger():
    from shared.tools.league.cap_scenario import _validate_legacy_signings
    moves = [
        {"kind": "signing", "player": "Trigger", "amount": 5_515_000,
         "years": 1, "mechanism": "ntmle"},
        {"kind": "trade_out", "player": "Salary Out", "amount": 500_000},
        {"kind": "signing", "player": "Later Bird", "amount": 1_357_763,
         "years": 1, "mechanism": "bird", "prior_team": "TST",
         "free_agent_status": "qualifying_veteran"},
    ]
    out = _validate_legacy_signings(
        "TST", moves, 203_500_000, lines=dict(CAP), season="2026-27")
    first, later = out["validations"]
    assert first["outcome"] == "legal_approximation"
    assert first["hard_cap_trigger"] == FIRST
    assert first["post_move_payroll"] == CAP["apron1"]
    assert later["outcome"] == "illegal"
    assert later["hard_cap_trigger"] == ""
    assert any("active first apron hard cap" in issue
               for issue in later["blocking_issues"])

    blocked = [
        {"kind": "signing", "player": "Illegal Trigger", "amount": 5_516_000,
         "years": 1, "mechanism": "ntmle"},
        {"kind": "signing", "player": "Unrestricted Bird", "amount": 1_357_763,
         "years": 1, "mechanism": "bird", "prior_team": "TST",
         "free_agent_status": "qualifying_veteran"},
    ]
    blocked_out = _validate_legacy_signings(
        "TST", blocked, 203_500_000, lines=dict(CAP), season="2026-27")
    illegal, bird = blocked_out["validations"]
    assert illegal["outcome"] == "illegal"
    assert illegal["hard_cap_trigger"] == FIRST
    assert illegal["hard_cap_violations"] == [FIRST]
    assert bird["outcome"] == "legal_approximation"
    assert bird["hard_cap_trigger"] == ""
