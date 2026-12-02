import asyncio

from shared.tools.sql_exec import _rewrite_like_on_numeric, sql_exec


def test_like_on_bigint_column_rewritten_to_cast():
    query = ("SELECT person_id FROM silver_hist_shots "
             "WHERE person_id LIKE '162%' LIMIT 2")
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == ["person_id"]
    assert "CAST(person_id AS TEXT)" in rewritten
    assert "LIKE '162%'" in rewritten


def test_like_on_varchar_column_untouched():
    query = ("SELECT player_name FROM silver_hist_shots "
             "WHERE player_name LIKE '%Curry%' LIMIT 1")
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == []
    assert rewritten == query


def test_equality_on_numeric_column_untouched():
    query = ("SELECT person_id FROM silver_hist_shots "
             "WHERE person_id = 1629029 LIMIT 1")
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == []
    assert rewritten == query


def test_malformed_sql_returns_input_unchanged():
    query = "SELCT person_id WHERE WHERE LIKE 'x'"
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == []
    assert rewritten == query


def test_multi_statement_returns_input_unchanged():
    query = "SELECT 1; SELECT 2"
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == []
    assert rewritten == query


def test_not_like_on_numeric_also_rewritten():
    query = ("SELECT person_id FROM silver_hist_shots "
             "WHERE person_id NOT LIKE '000%' LIMIT 1")
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == ["person_id"]
    assert "CAST(person_id AS TEXT)" in rewritten


def test_nonexistent_column_not_rewritten():
    query = ("SELECT person_id FROM silver_hist_shots "
             "WHERE zzz_no_such_col LIKE '1%' LIMIT 1")
    rewritten, cols = _rewrite_like_on_numeric(query)
    assert cols == []


def test_end_to_end_like_prefix_on_numeric_returns_rows():
    result = asyncio.run(sql_exec.ainvoke({"sql": (
        "SELECT person_id, COUNT(*) AS n FROM silver_hist_shots "
        "WHERE person_id LIKE '162%' AND season = 2024 "
        "GROUP BY person_id ORDER BY n DESC LIMIT 2")}))
    assert result["ok"] is True
    assert result["row_count"] == 2
    assert result["meta"]["like_cast_rewrites"] == ["person_id"]
    for row in result["rows"]:
        assert str(row["person_id"]).startswith("162")


def test_end_to_end_varchar_like_has_no_rewrite_disclosure():
    result = asyncio.run(sql_exec.ainvoke({"sql": (
        "SELECT player_name FROM silver_hist_shots "
        "WHERE player_name LIKE '%Curry%' AND season = 2024 LIMIT 1")}))
    assert result["ok"] is True
    assert result["meta"]["like_cast_rewrites"] == []
