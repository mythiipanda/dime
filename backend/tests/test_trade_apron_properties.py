import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import CAP, allowed_incoming
from shared.tools.league.trade_legality import _evaluate_team

LINES = dict(CAP)
MONEY = st.integers(min_value=1, max_value=70_000_000)
ROOM = st.integers(min_value=0, max_value=40_000_000)


@given(outgoing=MONEY, extra=st.integers(min_value=1, max_value=30_000_000),
       over=st.booleans(), room=ROOM)
@settings(max_examples=600, deadline=None, derandomize=True)
def test_allowed_incoming_monotone_in_outgoing(outgoing, extra, over, room):
    low, _ = allowed_incoming(outgoing, over, room)
    high, _ = allowed_incoming(outgoing + extra, over, room)
    assert high >= low, (
        f"monotonicity broken: allowed({outgoing})={low} "
        f"allowed({outgoing + extra})={high} over_apron1={over} room={room}")


@given(outgoing=MONEY, room=ROOM)
@settings(max_examples=400, deadline=None, derandomize=True)
def test_above_first_apron_never_take_back_more(outgoing, room):
    allowed, rule = allowed_incoming(outgoing, True, room)
    assert allowed <= outgoing, (
        f"over-apron1 team allowed more than outgoing: "
        f"outgoing={outgoing} allowed={allowed} rule={rule!r}")
    below, below_rule = allowed_incoming(outgoing, False, room)
    assert below > outgoing, (
        f"below-apron1 team lost all cushion: "
        f"outgoing={outgoing} allowed={below} rule={below_rule!r}")


def _side(pay_before, outgoing, incoming, split=1):
    out_rows = []
    if outgoing:
        base, remainder = divmod(outgoing, split)
        for index in range(split):
            salary = base + (remainder if index == 0 else 0)
            if salary:
                out_rows.append({"player": f"Out {index + 1}",
                                 "salary": salary})
    in_rows = [{"player": "In 1", "salary": incoming}] if incoming else []
    return {"out_names": [r["player"] for r in out_rows],
            "out_total": outgoing,
            "out_rows": out_rows,
            "in_names": [r["player"] for r in in_rows],
            "in_rows": in_rows,
            "in_total": incoming,
            "pay_before": pay_before}


def _eval(side, team="BOS", cash_moves=None):
    return _evaluate_team(team, side, [], cash_moves or [], [], None, None,
                          0, 2026, LINES)


@given(pay_before=st.integers(min_value=LINES["apron2"] + 1,
                              max_value=LINES["apron2"] + 20_000_000),
       outgoing=st.integers(min_value=10_000_000, max_value=20_000_000),
       incoming=st.integers(min_value=1, max_value=19_000_000))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_aggregation_issue_iff_over_second_apron(pay_before, outgoing,
                                                 incoming):
    side = _side(pay_before, outgoing, incoming, split=2)
    row, issues = _eval(side)
    pay_after = pay_before - outgoing + incoming
    aggregated_issue = any("cannot aggregate" in issue for issue in issues)
    over_apron2 = pay_after > LINES["apron2"]
    if row["aggregates"] and over_apron2:
        assert aggregated_issue, (
            f"over-apron2 aggregation without issue: pay_after={pay_after} "
            f"aggregates={row['aggregates']} issues={issues!r}")
    if not over_apron2:
        assert not aggregated_issue, (
            f"aggregation issue below apron2: pay_after={pay_after} "
            f"issues={issues!r}")


def test_aggregation_path_actually_exercised():
    side = _side(LINES["apron2"] + 5_000_000, 20_000_000, 18_000_000,
                 split=2)
    row, issues = _eval(side)
    assert row["aggregates"], (
        f"two-player combined outgoing not flagged as aggregation: "
        f"row={row!r}")
    assert any("cannot aggregate" in issue for issue in issues)


@given(pay_a=st.integers(min_value=125_000_000, max_value=228_000_000),
       pay_b=st.integers(min_value=125_000_000, max_value=228_000_000),
       moving=st.integers(min_value=5_000_000, max_value=45_000_000),
       counter=st.integers(min_value=1, max_value=45_000_000))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_two_team_views_mirror(pay_a, pay_b, moving, counter):
    side_a = _side(pay_a, moving, counter)
    side_b = _side(pay_b, counter, moving)
    row_a, issues_a = _eval(side_a, team="BOS")
    row_b, issues_b = _eval(side_b, team="MIA")
    assert row_a["outgoing"] == row_b["incoming"] == moving
    assert row_a["incoming"] == row_b["outgoing"] == counter
    assert row_a["payroll_after"] == pay_a - moving + counter
    assert row_b["payroll_after"] == pay_b - counter + moving
    over_a = row_a["payroll_after"] > LINES["apron1"]
    over_b = row_b["payroll_after"] > LINES["apron1"]
    if over_a and not over_b:
        assert row_a["allowed_incoming"] <= moving or row_a["matching_ok"]
    if over_b and not over_a:
        assert row_b["allowed_incoming"] <= counter or row_b["matching_ok"]
    cash = [{"from": "BOS", "to": "MIA", "amount": 2_000_000}]
    row_a2, _ = _eval(side_a, team="BOS", cash_moves=cash)
    row_b2, _ = _eval(side_b, team="MIA", cash_moves=cash)
    assert row_a2["cash_out"] == row_b2["cash_in"] == 2_000_000
    assert row_a2["cash_in"] == row_b2["cash_out"] == 0
    if row_a2["payroll_after"] > LINES["apron2"]:
        assert any("cannot send cash" in issue for issue in
                   _eval(side_a, team="BOS", cash_moves=cash)[1])


@given(pay_before=st.integers(min_value=125_000_000, max_value=228_000_000),
       outgoing=st.integers(min_value=0, max_value=60_000_000),
       incoming=st.integers(min_value=0, max_value=60_000_000))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_evaluate_team_deterministic_and_input_immutable(pay_before,
                                                         outgoing, incoming):
    side = _side(pay_before, outgoing, incoming)
    snapshot = {k: (list(v) if isinstance(v, list) else v)
                for k, v in side.items()}
    row1, issues1 = _eval(side)
    row2, issues2 = _eval(side)
    assert row1 == row2 and issues1 == issues2
    for key, value in snapshot.items():
        assert side[key] == value, f"input mutated at {key}"
