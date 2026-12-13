import json
import tempfile
from contextlib import contextmanager
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

CAP_2026 = 164_961_000
APRON1_2026 = 209_015_000
APRON2_2026 = 221_686_000
EXPANDED_CUSHION_2026 = 9_096_000
TPE_CUSHION = 250_000
EXPANDED_LOW_MAX = EXPANDED_CUSHION_2026 - TPE_CUSHION
EXPANDED_MID_MAX = 4 * EXPANDED_LOW_MAX


@contextmanager
def _seeded_rows(rows):
    from shared import store

    old_db_path = store.DB_PATH
    old_lock_path = store.LOCK_PATH
    store.warehouse_pool_clear()
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / "simple_swap_oracle.duckdb"
        con = duckdb.connect(str(path))
        try:
            con.execute(
                "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
                "PLAYER_ID BIGINT, SALARY_2026_27 BIGINT, _season VARCHAR, "
                "_fetched_at VARCHAR)")
            for index, (name, team, salary) in enumerate(rows, 1):
                con.execute(
                    "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, '2026-27', "
                    "'2026-10-01')", [name, team, index, salary])
            con.execute(
                "CREATE TABLE silver_cap_room (CAP_SEASON VARCHAR, "
                "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
                "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT)")
            con.execute(
                "INSERT INTO silver_cap_room VALUES ('2026-27', ?, ?, ?, ?)",
                [CAP_2026, 200_428_000, APRON1_2026, APRON2_2026])
        finally:
            con.close()
        store.DB_PATH = path
        store.LOCK_PATH = root / ".write.lock"
        store.warehouse_tables_cache_clear()
        store.warehouse_pool_clear()
        try:
            yield
        finally:
            store.DB_PATH = old_db_path
            store.LOCK_PATH = old_lock_path
            store.warehouse_tables_cache_clear()
            store.warehouse_pool_clear()


def _roster(team, payroll, star_name, star_salary):
    filler = payroll - star_salary
    assert filler > 0
    base, remainder = divmod(filler, 10)
    rows = [(star_name, team, star_salary)]
    for index in range(10):
        amount = base + (remainder if index == 0 else 0)
        rows.append((f"{team} Filler {index}", team, amount))
    return rows


@contextmanager
def _seeded_swap(pay_a, pay_b, salary_a, salary_b):
    rows = (_roster("BOS", pay_a, "Alpha One", salary_a)
            + _roster("MIA", pay_b, "Beta Two", salary_b))
    with _seeded_rows(rows):
        yield


def _legs():
    return [
        {"from": "BOS", "to": "MIA", "players": "Alpha One"},
        {"from": "MIA", "to": "BOS", "players": "Beta Two"},
    ]


def _invoke_legality():
    from shared.tools import get_trade_legality

    return get_trade_legality.invoke({
        "legs": json.dumps(_legs()), "season": "2026-27",
        "evaluation_date": "2027-01-15"})


def _invoke_check():
    from shared.tools import get_trade_check

    return get_trade_check.invoke({
        "team_a": "BOS", "players_a": "Alpha One",
        "team_b": "MIA", "players_b": "Beta Two",
        "season": "2026-27", "evaluation_date": "2027-01-15"})


def _invoke_check_reversed():
    from shared.tools import get_trade_check

    return get_trade_check.invoke({
        "team_a": "MIA", "players_a": "Beta Two",
        "team_b": "BOS", "players_b": "Alpha One",
        "season": "2026-27", "evaluation_date": "2027-01-15"})


def _invoke_legality_reversed():
    from shared.tools import get_trade_legality

    return get_trade_legality.invoke({
        "legs": json.dumps(list(reversed(_legs()))), "season": "2026-27",
        "evaluation_date": "2027-01-15"})


def _pay_after(pay_before, outgoing, incoming):
    return pay_before - outgoing + incoming


def _oracle_allowed_incoming(outgoing, incoming, pay_before):
    pay_after = _pay_after(pay_before, outgoing, incoming)
    if pay_after > APRON1_2026:
        return outgoing
    if outgoing <= EXPANDED_LOW_MAX:
        matched = outgoing * 2 + TPE_CUSHION
    elif outgoing <= EXPANDED_MID_MAX:
        matched = outgoing + EXPANDED_CUSHION_2026
    else:
        matched = outgoing * 5 // 4 + TPE_CUSHION
    cap_room = max(0, CAP_2026 - pay_before)
    room_matched = outgoing + cap_room + TPE_CUSHION
    if cap_room > 0 and room_matched > matched:
        return room_matched
    return matched


def _oracle_uses_expanded(outgoing, incoming, pay_before):
    if outgoing <= 0 or incoming <= outgoing:
        return False
    pay_after = _pay_after(pay_before, outgoing, incoming)
    cushion = 0 if pay_after > APRON1_2026 else TPE_CUSHION
    if incoming <= outgoing + cushion:
        return False
    cap_room = max(0, CAP_2026 - pay_before)
    if cap_room > 0 and incoming <= outgoing + cap_room + cushion:
        return False
    return True


def _oracle_side(pay_before, outgoing, incoming):
    allowed = _oracle_allowed_incoming(outgoing, incoming, pay_before)
    salary_fit = incoming <= allowed
    expanded = _oracle_uses_expanded(outgoing, incoming, pay_before)
    pay_after = _pay_after(pay_before, outgoing, incoming)
    hard_cap_violation = expanded and pay_after > APRON1_2026
    return {
        "pay_after": pay_after,
        "allowed": allowed,
        "salary_fit": salary_fit,
        "expanded": expanded,
        "hard_cap_violation": hard_cap_violation,
        "side_legal": salary_fit and not hard_cap_violation,
    }


def _oracle(pay_a, pay_b, salary_a, salary_b):
    return {
        "BOS": _oracle_side(pay_a, salary_a, salary_b),
        "MIA": _oracle_side(pay_b, salary_b, salary_a),
    }


def _check_key(team):
    return "team_a" if team == "BOS" else "team_b"


def _hard_cap_aprons(value):
    return [part for part in str(value or "").split("+") if part]


def _assert_legal_hard_cap_never_crosses_line(team, row, pay_before, legal):
    if not legal:
        return
    pay_after = int(row["payroll_after"])
    lines = {"first apron": APRON1_2026, "second apron": APRON2_2026}
    for apron in _hard_cap_aprons(row.get("hard_cap")):
        line = lines[apron]
        context = (team, row, pay_before, apron, line)
        assert pay_after <= line, context
        if pay_before >= line:
            assert pay_after <= pay_before, context


def _assert_legality_side(row, expected, pay_before):
    team = row["team"]
    context = (team, row, expected, pay_before)
    assert row["outgoing"] == expected["outgoing"], context
    assert row["incoming"] == expected["incoming"], context
    assert row["payroll_before"] == pay_before, context
    assert row["payroll_after"] == expected["oracle"]["pay_after"], context
    assert row["allowed_incoming"] == expected["oracle"]["allowed"], context
    assert row["matching_ok"] is expected["oracle"]["salary_fit"], context
    assert row["expanded_required"] is expected["oracle"]["expanded"], context
    violations = row["hard_cap_violations"] or []
    assert ("first apron" in violations) is expected["oracle"]["hard_cap_violation"], context


def _assert_check_side(row, expected, pay_before):
    context = (row, expected, pay_before)
    assert row["out"] == expected["outgoing"], context
    assert row["payroll"] == pay_before, context
    assert row["payroll_after"] == expected["oracle"]["pay_after"], context
    assert row["allowed_in"] == expected["oracle"]["allowed"], context
    assert row["expanded_required"] is expected["oracle"]["expanded"], context
    violations = row["hard_cap_violations"] or []
    assert ("first apron" in violations) is expected["oracle"]["hard_cap_violation"], context


salary_strategy = st.integers(min_value=1_000_000, max_value=55_000_000)
payroll_strategy = st.integers(min_value=140_000_000, max_value=224_000_000)


@given(pay_a=payroll_strategy, pay_b=payroll_strategy,
       salary_a=salary_strategy, salary_b=salary_strategy)
@settings(max_examples=70, deadline=None, derandomize=True)
def test_simple_swaps_follow_independent_cba_band_oracle(
        pay_a, pay_b, salary_a, salary_b):
    with _seeded_swap(pay_a, pay_b, salary_a, salary_b):
        legality = _invoke_legality()
        check = _invoke_check()
        assert legality["ok"] is True, legality
        assert check["ok"] is True, check
        oracle = _oracle(pay_a, pay_b, salary_a, salary_b)
        expected_legal = oracle["BOS"]["side_legal"] and oracle["MIA"]["side_legal"]
        expectations = {
            "BOS": {"outgoing": salary_a, "incoming": salary_b,
                    "pay_before": pay_a, "oracle": oracle["BOS"]},
            "MIA": {"outgoing": salary_b, "incoming": salary_a,
                    "pay_before": pay_b, "oracle": oracle["MIA"]},
        }
        rows = {row["team"]: row for row in legality["rows"]}
        for team, expected in expectations.items():
            _assert_legality_side(rows[team], expected, expected["pay_before"])
            check_row = check["rows"][_check_key(team)]
            _assert_check_side(check_row, expected, expected["pay_before"])
            _assert_legal_hard_cap_never_crosses_line(
                team, rows[team], expected["pay_before"], expected_legal)
            _assert_legal_hard_cap_never_crosses_line(
                team, check_row, expected["pay_before"], expected_legal)
        context = (pay_a, pay_b, salary_a, salary_b, oracle,
                   legality["issues"], check["rows"]["issues"])
        assert legality["legal"] is expected_legal, context
        assert check["rows"]["legal"] is expected_legal, context
        if expected_legal:
            assert legality["issues"] == [], context
            assert check["rows"]["issues"] == [], context
            for expected in expectations.values():
                assert expected["incoming"] <= expected["oracle"]["allowed"], context
        else:
            assert legality["issues"], context
            assert check["rows"]["issues"], context


@given(pay_a=payroll_strategy, pay_b=payroll_strategy, salary=salary_strategy)
@settings(max_examples=45, deadline=None, derandomize=True)
def test_identical_single_player_salaries_are_always_band_legal(
        pay_a, pay_b, salary):
    with _seeded_swap(pay_a, pay_b, salary, salary):
        legality = _invoke_legality()
        check = _invoke_check()
        context = (pay_a, pay_b, salary, legality, check)
        assert legality["ok"] is True, context
        assert check["ok"] is True, context
        assert legality["legal"] is True, context
        assert legality["issues"] == [], context
        assert check["rows"]["legal"] is True, context
        assert check["rows"]["issues"] == [], context
        rows = {row["team"]: row for row in legality["rows"]}
        assert rows["BOS"]["payroll_after"] == pay_a, context
        assert rows["MIA"]["payroll_after"] == pay_b, context
        assert rows["BOS"]["matching_ok"] is True, context
        assert rows["MIA"]["matching_ok"] is True, context
        assert rows["BOS"]["hard_cap"] == "", context
        assert rows["MIA"]["hard_cap"] == "", context
        assert check["rows"]["team_a"]["payroll_after"] == pay_a, context
        assert check["rows"]["team_b"]["payroll_after"] == pay_b, context


@given(pay_a=payroll_strategy, pay_b=payroll_strategy,
       salary_a=salary_strategy, salary_b=salary_strategy)
@settings(max_examples=30, deadline=None, derandomize=True)
def test_leg_order_and_trade_check_side_order_are_symmetric(
        pay_a, pay_b, salary_a, salary_b):
    with _seeded_swap(pay_a, pay_b, salary_a, salary_b):
        forward = _invoke_legality()
        reversed_legs = _invoke_legality_reversed()
        check = _invoke_check()
        reversed_check = _invoke_check_reversed()
        context = (pay_a, pay_b, salary_a, salary_b,
                   forward, reversed_legs, check, reversed_check)
        assert forward["ok"] is True, context
        assert reversed_legs["ok"] is True, context
        assert check["ok"] is True, context
        assert reversed_check["ok"] is True, context
        assert reversed_legs["rows"] == forward["rows"], context
        assert reversed_legs["legal"] == forward["legal"], context
        assert sorted(reversed_legs["issues"]) == sorted(forward["issues"]), context
        assert reversed_check["rows"]["team_a"] == check["rows"]["team_b"], context
        assert reversed_check["rows"]["team_b"] == check["rows"]["team_a"], context
        assert reversed_check["rows"]["legal"] == check["rows"]["legal"], context
        assert sorted(reversed_check["rows"]["issues"]) == sorted(check["rows"]["issues"]), context


@pytest.mark.parametrize(
    ("key", "payload", "needle"),
    [
        ("cash", [{"from": "BOS", "to": "MIA", "amount": 1.5}], "integer"),
        ("cash", [{"from": "BOS", "to": "MIA", "amount": True}], "integer"),
        ("cash", [{"from": "BOS", "to": "MIA", "amount": 0}], "positive"),
        ("cash", [{"from": "BOS", "to": "MIA", "amount": -1}], "positive"),
        ("cash", [{"from": "BOS", "to": "MIA", "amount": None}], "explicit null"),
        ("cash", [{"from": "BOS", "to": "MIA", "amount": 1, "memo": "x"}], "unknown key"),
        ("tpe", [{"team": "BOS", "amount": 1.5, "kind": "ordinary"}], "integer"),
        ("tpe", [{"team": "BOS", "amount": True, "kind": "ordinary"}], "integer"),
        ("tpe", [{"team": "BOS", "amount": 0, "kind": "ordinary"}], "positive"),
        ("tpe", [{"team": "BOS", "amount": 100, "kind": "ordinary", "origin_year": None}], "explicit null"),
        ("cash_ledger", [{"team": "BOS", "sent": -1, "received": 0}], "non-negative"),
        ("cash_ledger", [{"team": "BOS", "sent": 1.5, "received": 0}], "non-negative integer"),
        ("player_trade_terms", [{"player": "Alpha One", "trade_kicker_amount": -1}], "non-negative integer"),
        ("player_trade_terms", [{"player": "Alpha One", "signed_as_free_agent": True}], "signed_date"),
    ])
def test_invalid_structured_inputs_fail_closed_without_partial_verdict(key, payload, needle):
    from shared.tools import get_trade_legality

    out = get_trade_legality.invoke({
        "legs": json.dumps(_legs()), "season": "2026-27",
        key: json.dumps(payload)})
    assert out["ok"] is False
    assert isinstance(out.get("error"), str) and out["error"]
    assert needle in out["error"]
    assert "rows" not in out
    assert "legal" not in out
