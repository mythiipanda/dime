import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.cap_rules import apron_state

WAREHOUSE = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"


def lines_strategy():
    return st.fixed_dictionaries({
        "cap": st.integers(100_000_000, 200_000_000),
        "tax": st.integers(150_000_000, 260_000_000),
        "apron1": st.integers(160_000_000, 270_000_000),
        "apron2": st.integers(170_000_000, 290_000_000),
    })


@given(payroll=st.integers(0, 400_000_000), lines=lines_strategy())
@settings(max_examples=400)
def test_classification_is_monotone(payroll, lines):
    state = apron_state(payroll, lines)
    if state["over_apron2"]:
        assert state["over_apron1"] or lines["apron2"] <= lines["apron1"]
    if state["over_apron1"]:
        assert state["over_tax"] or lines["apron1"] <= lines["tax"]


@given(payroll=st.integers(0, 400_000_000), lines=lines_strategy())
@settings(max_examples=400)
def test_threshold_exactness(payroll, lines):
    state = apron_state(payroll, lines)
    assert state["over_tax"] == (payroll > lines["tax"])
    assert state["over_apron1"] == (payroll > lines["apron1"])
    assert state["over_apron2"] == (payroll > lines["apron2"])
    at_line = apron_state(lines["apron1"], lines)
    assert at_line["over_apron1"] is False
    one_over = apron_state(lines["apron1"] + 1, lines)
    assert one_over["over_apron1"] is True


@given(payroll=st.integers(0, 400_000_000), lines=lines_strategy())
@settings(max_examples=400)
def test_room_sign_matches_threshold(payroll, lines):
    state = apron_state(payroll, lines)
    assert state["room_apron1"] == lines["apron1"] - payroll
    assert state["room_apron2"] == lines["apron2"] - payroll
    assert (state["room_apron1"] < 0) == state["over_apron1"]
    assert (state["room_apron2"] < 0) == state["over_apron2"]


@given(payroll=st.integers(0, 400_000_000), lines=lines_strategy())
@settings(max_examples=200)
def test_classification_deterministic(payroll, lines):
    assert apron_state(payroll, lines) == apron_state(payroll, lines)


@pytest.mark.skipif(not WAREHOUSE.exists(), reason="canonical warehouse absent")
def test_cap_history_lines_are_ordered():
    con = duckdb.connect(str(WAREHOUSE), read_only=True)
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_cap_history" not in tables:
            pytest.skip("cap history table absent")
        line_rows = con.execute(
            "SELECT season, salary_cap, luxury_tax, apron_1, apron_2 "
            "FROM silver_cap_history").fetchall()
        assert line_rows, "no cap history rows"
        complete = [r for r in line_rows if all(v is not None for v in r[1:])]
        assert complete, "no complete cap-line rows"
        for season, cap, tax, a1, a2 in complete:
            assert cap < tax <= a1 < a2, f"{season}: cap-line ordering broken"
        partial = [r for r in line_rows if r not in complete]
        for season, cap, tax, a1, a2 in partial:
            present = [v for v in (cap, tax, a1, a2) if v is not None]
            assert present == sorted(present), f"{season}: present lines out of order"
    finally:
        con.close()


@pytest.mark.skipif(not WAREHOUSE.exists(), reason="canonical warehouse absent")
def test_projected_committed_salaries_classify_against_same_row_projected_lines():
    con = duckdb.connect(str(WAREHOUSE), read_only=True)
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_cap_room" not in tables:
            pytest.skip("cap room table absent")
        room_cols = {r[0] for r in con.execute("DESCRIBE silver_cap_room").fetchall()}
        required = {"TEAM", "CAP_SEASON", "COMMITTED_SALARY", "PROJECTED_CAP",
                    "PROJECTED_TAX", "PROJECTED_APRON1", "PROJECTED_APRON2"}
        if not required.issubset(room_cols):
            pytest.skip("projected committed-salary columns absent")
        payrolls = con.execute(
            "SELECT TEAM, COMMITTED_SALARY, PROJECTED_CAP, PROJECTED_TAX, "
            "PROJECTED_APRON1, PROJECTED_APRON2 FROM silver_cap_room "
            "WHERE CAP_SEASON = '2027-28'").fetchall()
        assert payrolls, "no 2027-28 projected payroll rows"
        for team, payroll, cap, tax, a1, a2 in payrolls:
            assert all(v is not None for v in (payroll, cap, tax, a1, a2)), (
                f"{team}: incomplete projected payroll or cap-line values")
            payroll = int(payroll)
            lines = {"cap": cap, "tax": tax, "apron1": a1, "apron2": a2}
            state = apron_state(payroll, lines)
            assert isinstance(state["over_tax"], bool)
            assert state["over_tax"] == (payroll > lines["tax"])
            assert state["over_apron1"] == (payroll > lines["apron1"])
            assert state["over_apron2"] == (payroll > lines["apron2"])
            sane = payroll < 400_000_000
            assert sane, f"{team}: payroll ${payroll:,} beyond plausible bounds"
    finally:
        con.close()
