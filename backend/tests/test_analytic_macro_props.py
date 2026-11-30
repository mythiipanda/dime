import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.store.connections import _register_analytic_macros  # noqa: E402

import duckdb  # noqa: E402


def _con():
    con = duckdb.connect(":memory:")
    _register_analytic_macros(con)
    return con


def _ref_mmss(x):
    if x is None or x == "":
        return 0.0
    parts = str(x).split(":")
    return float(parts[0]) + float(parts[1]) / 60.0 if len(parts) > 1 else float(parts[0])


@settings(max_examples=60, derandomize=True, deadline=None)
@given(
    mins=st.integers(min_value=0, max_value=4800),
    secs=st.integers(min_value=0, max_value=59),
)
def test_mmss_dec_matches_reference(mins, secs):
    con = _con()
    text = f"{mins}:{secs:02d}"
    got = con.execute("SELECT mmss_dec(?)", [text]).fetchone()[0]
    assert abs(got - _ref_mmss(text)) < 1e-9
    con.close()


@settings(max_examples=40, derandomize=True, deadline=None)
@given(x=st.one_of(st.none(), st.just(""), st.just("0:00")))
def test_mmss_dec_blank_and_null_are_zero(x):
    con = _con()
    got = con.execute("SELECT mmss_dec(?)", [x]).fetchone()[0]
    assert got == 0.0
    con.close()


@settings(max_examples=60, derandomize=True, deadline=None)
@given(
    stat=st.floats(min_value=0, max_value=60, allow_nan=False),
    mins=st.floats(min_value=0.01, max_value=48, allow_nan=False),
)
def test_per36_arithmetic(stat, mins):
    con = _con()
    got = con.execute("SELECT per36(?, ?)", [stat, mins]).fetchone()[0]
    assert abs(got - stat * 36.0 / mins) < 1e-6
    con.close()


@settings(max_examples=20, derandomize=True)
@given(stat=st.floats(min_value=0, max_value=60, allow_nan=False))
def test_per36_zero_minutes_null_not_error(stat):
    con = _con()
    assert con.execute("SELECT per36(?, 0.0)", [stat]).fetchone()[0] is None
    assert con.execute("SELECT per36(?, NULL)", [stat]).fetchone()[0] is None
    con.close()


def test_macros_registered_on_readonly_warehouse_connections(tmp_path):
    wh = tmp_path / "wh.duckdb"
    seed = duckdb.connect(str(wh))
    seed.execute("CREATE TABLE t AS SELECT '5:00' AS minutes")
    seed.close()
    con = duckdb.connect(str(wh), read_only=True)
    _register_analytic_macros(con)
    assert con.execute("SELECT mmss_dec(minutes) FROM t").fetchone()[0] == 5.0
    con.close()


def test_macro_registration_never_breaks_connection():
    con = _con()
    assert con.execute("SELECT 1").fetchone()[0] == 1
    con.close()
