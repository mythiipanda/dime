import sys
from pathlib import Path

from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.season_semantics import _result_vocabulary

EX = dict(max_examples=60, deadline=None, derandomize=True)

cat_value = st.one_of(st.text(min_size=1, max_size=20), st.integers())
row_count = st.integers(min_value=3, max_value=60)


def rows_with(values, key="col"):
    return [{key: v} for v in values]


@given(values=st.lists(cat_value, min_size=3, max_size=60))
@settings(**EX)
def test_fires_exactly_at_categorical_spread(values):
    rows = rows_with(values)
    out = _result_vocabulary(rows, "col")
    distinct = sorted({repr(v): v for v in values}.values(), key=str)
    n = len(distinct)
    density_ok = n <= max(2, len(rows) // 4)
    should_fire = 1 < n <= 12 and density_ok
    if should_fire:
        assert out == distinct, (values, out)
    else:
        assert out == [], (values, out)


@given(values=st.lists(cat_value, min_size=0, max_size=2))
@settings(**EX)
def test_never_fires_under_three_rows(values):
    assert _result_vocabulary(rows_with(values), "col") == []


@given(v=cat_value, n=st.integers(min_value=3, max_value=40))
@settings(**EX)
def test_never_fires_on_single_distinct_value(v, n):
    assert _result_vocabulary(rows_with([v] * n), "col") == []


@given(values=st.lists(cat_value, min_size=13, max_size=40, unique=True))
@settings(**EX)
def test_never_fires_above_cap(values):
    rows = rows_with((values * 4)[:max(3, len(values))])
    assert _result_vocabulary(rows, "col") == []


@given(n=st.integers(min_value=3, max_value=40))
@settings(**EX)
def test_floats_never_enter_vocabulary(n):
    rows = [{"col": float(i)} for i in range(n)]
    assert _result_vocabulary(rows, "col") == []


@given(n=st.integers(min_value=3, max_value=40))
@settings(**EX)
def test_none_values_never_enter_vocabulary(n):
    rows = [{"col": None} for _ in range(n)]
    assert _result_vocabulary(rows, "col") == []


@given(values=st.lists(cat_value, min_size=3, max_size=60))
@settings(**EX)
def test_output_bounded_at_cap(values):
    out = _result_vocabulary(rows_with(values), "col")
    assert len(out) <= 12


@given(values=st.lists(cat_value, min_size=3, max_size=60))
@settings(**EX)
def test_rows_never_mutated(values):
    rows = rows_with(values)
    snapshot = [dict(r) for r in rows]
    _result_vocabulary(rows, "col")
    assert rows == snapshot


@given(values=st.lists(cat_value, min_size=3, max_size=60))
@settings(**EX)
def test_missing_key_rows_are_skipped(values):
    rows = rows_with(values) + [{"other": 1}, {"other": 2}]
    plain = _result_vocabulary(rows_with(values), "col")
    mixed = _result_vocabulary(rows, "col")
    n_rows_diff = len(rows) - len(values)
    assert isinstance(mixed, list)
    assert set(mixed) <= set(plain) or mixed == plain or len(mixed) == 0


@given(values=st.lists(cat_value, min_size=4, max_size=30, unique=True), key=st.sampled_from(["a", "b"]))
@settings(**EX)
def test_sorted_output_when_firing(values, key):
    rows = rows_with(values, key)
    out = _result_vocabulary(rows, key)
    if out:
        assert out == sorted(out, key=str)


def test_zero_warehouse_access(monkeypatch):
    import duckdb
    def boom(*a, **k):
        raise AssertionError('vocabulary touched the warehouse')
    monkeypatch.setattr(duckdb, 'connect', boom)
    rows = rows_with(['x', 'y', 'x', 'y', 'x', 'y', 'x', 'y'])
    assert _result_vocabulary(rows, 'col') == ['x', 'y']
