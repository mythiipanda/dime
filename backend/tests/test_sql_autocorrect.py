import pytest
from hypothesis import given, settings, strategies as st

from analyst.tools import sql_hints


@pytest.fixture(autouse=True)
def _columns(monkeypatch):
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_salaries": {"PLAYER_NAME": "text", "TEAM": "text",
                            "_season": "text", "SALARY_2026_27": "numeric"},
        "silver_advanced": {"PLAYER_NAME": "text", "NET_RATING": "numeric",
                            "_season": "text"},
    })


def _binder(col):
    return f'Binder Error: Referenced column "{col}" not found in FROM clause!'


def test_case_only_difference_rewrites():
    sql = "select player_name, TEAM from silver_salaries where TEAM = 'BOS'"
    out = sql_hints.safe_autocorrect_sql(sql, _binder("player_name"), sql_hints._warehouse_columns())
    assert out is not None
    fixed, corrections = out
    assert corrections == [("player_name", "PLAYER_NAME")]
    assert "PLAYER_NAME" in fixed
    assert "player_name," not in fixed


def test_underscore_prefix_rewrites():
    sql = "select TEAM from silver_salaries where season = '2025-26'"
    out = sql_hints.safe_autocorrect_sql(sql, _binder("season"), sql_hints._warehouse_columns())
    assert out is not None
    fixed, corrections = out
    assert corrections == [("season", "_season")]
    assert "_season = '2025-26'" in fixed


@given(st.text(alphabet="season abcdefg_", min_size=1, max_size=40))
@settings(max_examples=100)
def test_never_rewrites_inside_string_literals(literal):
    sql = f"select TEAM from silver_salaries where TEAM = '{literal}' and season = 'x'"
    out = sql_hints.safe_autocorrect_sql(sql, _binder("season"), sql_hints._warehouse_columns())
    assert out is not None
    fixed, _ = out
    assert f"'{literal}'" in fixed


@given(st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=3, max_size=20))
@settings(max_examples=100)
def test_never_rewrites_when_no_unambiguous_candidate(col):
    if col in ("player_name", "season"):
        return
    sql = f"select TEAM from silver_salaries where {col} = 1"
    out = sql_hints.safe_autocorrect_sql(sql, _binder(col), sql_hints._warehouse_columns())
    assert out is None


def test_multi_column_ambiguity_never_rewrites():
    sql = "select rating from silver_advanced where rating > 5"
    out = sql_hints.safe_autocorrect_sql(sql, _binder("rating"), sql_hints._warehouse_columns())
    assert out is None


def test_no_table_reference_never_rewrites():
    sql = "select 1"
    out = sql_hints.safe_autocorrect_sql(sql, _binder("season"), sql_hints._warehouse_columns())
    assert out is None


@given(st.sampled_from(["season", "player_name"]))
@settings(max_examples=10)
def test_rewrite_is_deterministic(col):
    sql = "select TEAM from silver_salaries where season = 'x'" if col == "season" \
        else "select player_name from silver_salaries"
    first = sql_hints.safe_autocorrect_sql(sql, _binder(col), sql_hints._warehouse_columns())
    second = sql_hints.safe_autocorrect_sql(sql, _binder(col), sql_hints._warehouse_columns())
    assert first == second
