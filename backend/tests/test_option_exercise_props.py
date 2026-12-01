import sys
from pathlib import Path

import hypothesis.strategies as st
from hypothesis import given, settings

sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_cap_projection import memory_con, project, block

OPTION_TYPES = ["player", "team", "early-termination"]


def option_rows(option_type, salary):
    return [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Opt", "TST", 2, salary * 3,
         None, salary, None, None, None, option_type, None, None),
    ]


@given(option_type=st.sampled_from(["player", "team"]),
       salary=st.integers(1_000_000, 50_000_000))
@settings(max_examples=40, deadline=None)
def test_exercise_is_numerically_neutral_for_all_option_types(option_type, salary):
    season = "2027-28"
    rows = option_rows(option_type, salary)
    con = memory_con(rows)
    try:
        base = project(con, [], season=season)
        con.close()
    except Exception:
        con.close()
        raise
    con = memory_con(rows)
    try:
        ex = project(con, [{"kind": "option_decision", "player": "Opt", "exercise": True}],
                     season=season)
    finally:
        con.close()
    assert ex["errors"] == [], f"valid {option_type} exercise must not error: {ex['errors']}"
    for s in base["seasons"]:
        other = block(ex, s["season"])
        assert s["pay_after"] == other["pay_after"], (
            f"exercise must be cap-neutral vs baseline in {s['season']} "
            "— the ledger already carries the option-year salary")
        assert s["roster_after"] == other["roster_after"], "exercise must not change roster counts"


@given(salary=st.integers(1_000_000, 50_000_000))
@settings(max_examples=40, deadline=None)
def test_eto_exercise_terminates_contract_forward(salary):
    rows = option_rows("early-termination", salary)
    con = memory_con(rows)
    try:
        base = project(con, [], season="2027-28")
        con.close()
    except Exception:
        con.close()
        raise
    con = memory_con(rows)
    try:
        ex = project(con, [{"kind": "option_decision", "player": "Opt", "exercise": True}],
                     season="2027-28")
    finally:
        con.close()
    assert ex["errors"] == [], f"ETO exercise must not error: {ex['errors']}"
    base_opt = block(base, "2027-28")
    ex_opt = block(ex, "2027-28")
    assert base_opt["pay_after"] - ex_opt["pay_after"] == salary, (
        "exercising an ETO terminates the contract — the option-year salary must come off")
    assert ex_opt["roster_after"] == base_opt["roster_after"] - 1, (
        "ETO exercise removes the player from the roster forward")


@given(option_type=st.sampled_from(OPTION_TYPES),
       salary=st.integers(1_000_000, 50_000_000))
@settings(max_examples=40, deadline=None)
def test_exercise_then_decline_and_reverse_both_error(option_type, salary):
    rows = option_rows(option_type, salary)
    for first, second in ((True, False), (False, True)):
        con = memory_con(rows)
        try:
            out = project(con, [
                {"kind": "option_decision", "player": "Opt", "exercise": first},
                {"kind": "option_decision", "player": "Opt", "exercise": second},
            ], season="2027-28")
        finally:
            con.close()
        assert len(out["errors"]) == 1, "the second contradictory decision must error exactly once"
        assert "already" in out["errors"][0]["error"]


@given(option_type=st.sampled_from(OPTION_TYPES),
       salary=st.integers(1_000_000, 50_000_000))
@settings(max_examples=30, deadline=None)
def test_double_exercise_errors_once(option_type, salary):
    rows = option_rows(option_type, salary)
    con = memory_con(rows)
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Opt", "exercise": True},
            {"kind": "option_decision", "player": "Opt", "exercise": True},
        ], season="2027-28")
    finally:
        con.close()
    assert len(out["errors"]) == 1
    assert "already exercised" in out["errors"][0]["error"]


@given(name_noise=st.sampled_from(["Nobody", "Alpha", "", "Optt"]))
@settings(max_examples=20, deadline=None)
def test_invalid_exercise_never_silently_succeeds(name_noise):
    rows = option_rows("player", 10_000_000)
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": name_noise, "exercise": True}],
                      season="2027-28")
    finally:
        con.close()
    assert out["errors"], (f"exercise for {name_noise!r} must error — either unmatched "
                           "on team or no pending option — never silently no-op")


def test_exercise_on_player_without_option_errors():
    rows = option_rows("player", 10_000_000)
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Alpha", "exercise": True}],
                      season="2027-28")
    finally:
        con.close()
    assert out["errors"], "Alpha has no option scheduled — exercise must not no-op"
