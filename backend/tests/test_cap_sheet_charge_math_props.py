import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.league.cap_sheet import (
    _charge_players,
    _money_state,
    _move_delta,
    _roster_charge,
)

minimums = st.integers(min_value=1_000_000, max_value=3_000_000)
counts = st.integers(min_value=0, max_value=20)


@given(players=counts, holds=counts, minimum=minimums)
@settings(max_examples=200, derandomize=True, deadline=None)
def test_roster_charge_never_negative_and_scales_with_minimum(players, holds,
                                                              minimum):
    charge = _roster_charge(players, holds, minimum)
    assert charge >= 0
    assert charge % minimum == 0


@given(players=counts, holds=counts, minimum=minimums)
@settings(max_examples=200, derandomize=True, deadline=None)
def test_roster_charge_fills_incomplete_roster_to_twelve(players, holds,
                                                         minimum):
    charge = _roster_charge(players, holds, minimum)
    slots = charge // minimum
    if players + holds < 12:
        assert slots == 12 - players - holds
        assert players + holds + slots == 12
    else:
        assert charge == 0


def test_contract_empty_roster_charges_twelve_minimums():
    minimum = 1_195_245
    assert _roster_charge(0, 0, minimum) == 12 * minimum


def test_contract_full_roster_or_holds_has_no_charge():
    minimum = 1_195_245
    assert _roster_charge(12, 0, minimum) == 0
    assert _roster_charge(15, 0, minimum) == 0
    assert _roster_charge(0, 12, minimum) == 0
    assert _roster_charge(9, 3, minimum) == 0
    assert _roster_charge(11, 0, minimum) == minimum
    assert _roster_charge(10, 1, minimum) == minimum
    assert _roster_charge(11, 1, minimum) == 0


@given(amount=st.integers(min_value=0, max_value=70_000_000))
@settings(max_examples=100, derandomize=True, deadline=None)
def test_move_delta_sign_by_kind(amount):
    assert _move_delta({"kind": "trade_out", "amount": amount}) == -amount
    assert _move_delta({"kind": "waive", "amount": amount}) == -amount
    assert _move_delta({"kind": "sign", "amount": amount}) == amount
    assert _move_delta({"kind": "trade_in", "amount": amount}) == amount
    assert _move_delta({"kind": "unknown_kind", "amount": amount}) == amount


def test_move_delta_missing_amount_is_zero():
    assert _move_delta({"kind": "sign"}) == 0
    assert _move_delta({"kind": "waive"}) == 0


def _sequence(hold_rows, players_before=13, minimum=1_195_245, payroll=0,
              roster_delta=0):
    return {
        "hold_rows": hold_rows,
        "charge_players_before": players_before,
        "charge_inputs": {"available": True, "minimum": minimum},
    }


def _hold(player, cap_hold, active=True):
    return {"player": player, "cap_hold": cap_hold, "active_in_baseline": active}


@given(payroll=st.integers(min_value=0, max_value=250_000_000),
       hold=st.integers(min_value=1, max_value=50_000_000),
       minimum=minimums)
@settings(max_examples=150, derandomize=True, deadline=None)
def test_money_state_team_salary_is_sum_of_components(payroll, hold, minimum):
    rows = [_hold("Alpha", hold)]
    seq = _sequence(rows, payroll=payroll, minimum=minimum)
    state = _money_state(seq, payroll, 0, set(), set())
    assert state["team_salary"] == (state["committed_payroll"]
                                    + state["cap_holds"]
                                    + state["roster_charges"])
    assert state["cap_holds"] == hold
    assert state["committed_payroll"] == payroll


@given(players=st.integers(min_value=0, max_value=15), minimum=minimums)
@settings(max_examples=150, derandomize=True, deadline=None)
def test_money_state_holds_reduce_roster_charge_slots(players, minimum):
    rows = [_hold("Alpha", 5_000_000), _hold("Beta", 4_000_000)]
    seq = _sequence(rows, players_before=players, minimum=minimum)
    with_holds = _money_state(seq, 0, 0, set(), set())
    assert with_holds["hold_count"] == 2
    charge_with = with_holds["roster_charges"]
    seq_none = _sequence([], players_before=players, minimum=minimum)
    charge_without = _money_state(seq_none, 0, 0, set(), set())["roster_charges"]
    expected_slots = max(0, 12 - players) - max(0, 12 - players - 2)
    assert charge_without - charge_with == max(0, expected_slots) * minimum


def test_contract_extinguished_hold_leaves_team_salary():
    rows = [_hold("Alpha", 5_000_000)]
    seq = _sequence(rows)
    kept = _money_state(seq, 0, 0, set(), set())
    dropped = _money_state(seq, 0, 0, set(), {"alpha"})
    assert kept["cap_holds"] == 5_000_000
    assert dropped["cap_holds"] == 0
    assert dropped["team_salary"] < kept["team_salary"]
    detail = dropped["details"][0]
    assert detail["included_in_team_salary"] is False
    assert detail["included_amount"] == 0


def test_contract_inactive_hold_included_only_when_activated():
    rows = [_hold("Alpha", 5_000_000, active=False)]
    seq = _sequence(rows)
    off = _money_state(seq, 0, 0, set(), set())
    assert off["cap_holds"] == 0
    assert off["hold_count"] == 0
    on = _money_state(seq, 0, 0, {"alpha"}, set())
    assert on["cap_holds"] == 5_000_000
    assert on["hold_count"] == 1


def test_contract_null_cap_hold_never_included():
    rows = [{"player": "Alpha", "cap_hold": None, "active_in_baseline": True}]
    seq = _sequence(rows)
    state = _money_state(seq, 0, 0, set(), set())
    assert state["cap_holds"] == 0
    assert state["details"][0]["included_in_team_salary"] is False


def test_contract_money_state_details_carry_money_unit():
    rows = [_hold("Alpha", 5_000_000)]
    seq = _sequence(rows)
    state = _money_state(seq, 0, 0, set(), set())
    assert state["details"][0]["included_money_unit"] == "usd_dollars"
    assert state["details"][0]["included_amount"] == 5_000_000


@given(players=st.integers(min_value=0, max_value=15), minimum=minimums)
@settings(max_examples=100, derandomize=True, deadline=None)
def test_money_state_without_charge_inputs_has_zero_charges(players, minimum):
    seq = {
        "hold_rows": [],
        "charge_players_before": players,
        "charge_inputs": {"available": False, "minimum": minimum},
    }
    state = _money_state(seq, 0, 0, set(), set())
    assert state["roster_charges"] == 0


@given(delta=st.integers(min_value=-5, max_value=5))
@settings(max_examples=50, derandomize=True, deadline=None)
def test_money_state_roster_delta_shifts_charge_players(delta):
    seq = _sequence([], players_before=10)
    state = _money_state(seq, 0, delta, set(), set())
    assert state["charge_players"] == 10 + delta


def test_charge_players_prefers_inputs_when_present():
    inputs = {"players_under_contract": 9}
    assert _charge_players(inputs, 14) == 9
    assert _charge_players({"players_under_contract": None}, 14) == 14
    assert _charge_players({}, 14) == 14
