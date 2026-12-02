import asyncio

from shared.tools.sql_exec import (_rewrite_like_on_numeric,
                                   _rewrite_mmss_casts,
                                   _rewrite_season_comparisons, sql_exec)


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


def test_season_label_literal_on_int_column_transcoded_to_end_year():
    query = "SELECT * FROM silver_hist_shots WHERE season = '2023-24' LIMIT 1"
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == ["season"]
    assert "season = 2024" in rewritten


def test_season_in_list_transcoded_per_element():
    query = ("SELECT * FROM silver_hist_shots "
             "WHERE season IN ('2022-23', '2023-24') LIMIT 1")
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == ["season=in-list"]
    assert "IN (2023, 2024)" in rewritten


def test_bare_int_on_label_column_transcoded_to_slug():
    query = "SELECT * FROM silver_hist_shots WHERE _season = 2024 LIMIT 1"
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == ["_season"]
    assert "_season = '2023-24'" in rewritten


def test_correct_int_on_int_column_untouched():
    query = "SELECT * FROM silver_hist_shots WHERE season = 2024 LIMIT 1"
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == []
    assert rewritten == query


def test_correct_label_on_label_column_untouched():
    query = "SELECT * FROM silver_hist_shots WHERE _season = '2023-24' LIMIT 1"
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == []
    assert rewritten == query


def test_invalid_label_not_transcoded():
    query = "SELECT * FROM silver_hist_shots WHERE season = '2023-99' LIMIT 1"
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == []


def test_nonseason_column_comparison_untouched():
    query = ("SELECT * FROM silver_hist_shots "
             "WHERE player_name = '2023-24' LIMIT 1")
    rewritten, cols = _rewrite_season_comparisons(query)
    assert cols == []


def test_end_to_end_label_and_int_encodings_agree():
    label_q = ("SELECT COUNT(*) AS n FROM silver_hist_shots "
               "WHERE season = '2023-24' AND person_id = 1629029")
    int_q = ("SELECT COUNT(*) AS n FROM silver_hist_shots "
             "WHERE _season = 2024 AND person_id = 1629029")
    ref_q = ("SELECT COUNT(*) AS n FROM silver_hist_shots "
             "WHERE season = 2024 AND person_id = 1629029")
    a = asyncio.run(sql_exec.ainvoke({"sql": label_q}))
    b = asyncio.run(sql_exec.ainvoke({"sql": int_q}))
    ref = asyncio.run(sql_exec.ainvoke({"sql": ref_q}))
    assert a["ok"] and b["ok"] and ref["ok"]
    assert a["rows"][0]["n"] == ref["rows"][0]["n"] > 0
    assert b["rows"][0]["n"] == ref["rows"][0]["n"]
    assert a["meta"]["season_literal_rewrites"] == ["season"]
    assert b["meta"]["season_literal_rewrites"] == ["_season"]
    assert ref["meta"]["season_literal_rewrites"] == []


def test_mmss_cast_rewritten_to_decimal_minutes():
    query = ("SELECT teamTricode, SUM(CAST(minutes AS DOUBLE)) AS total "
             "FROM silver_boxscores GROUP BY teamTricode")
    rewritten, cols = _rewrite_mmss_casts(query)
    assert cols == ["minutes"]
    assert "SPLIT_PART(minutes, ':', 1)" in rewritten
    assert "SPLIT_PART(minutes, ':', 2)" in rewritten
    assert "/ 60" in rewritten


def test_mmss_int_cast_also_rewritten():
    query = "SELECT CAST(minutes AS INTEGER) AS m FROM silver_boxscores LIMIT 1"
    rewritten, cols = _rewrite_mmss_casts(query)
    assert cols == ["minutes"]


def test_nonminutes_cast_untouched():
    query = "SELECT CAST(points AS DOUBLE) AS p FROM silver_boxscores LIMIT 1"
    rewritten, cols = _rewrite_mmss_casts(query)
    assert cols == []
    assert rewritten == query


def test_minutes_varchar_cast_untouched():
    query = "SELECT CAST(minutes AS VARCHAR) AS m FROM silver_boxscores LIMIT 1"
    rewritten, cols = _rewrite_mmss_casts(query)
    assert cols == []


def test_end_to_end_minutes_aggregation_returns_decimal_minutes():
    result = asyncio.run(sql_exec.ainvoke({"sql": (
        "SELECT teamTricode, SUM(CAST(minutes AS DOUBLE)) AS total_minutes "
        "FROM silver_boxscores WHERE GAME_ID = '0022400001' "
        "GROUP BY teamTricode ORDER BY teamTricode LIMIT 2")}))
    if not result["ok"] or not result["rows"]:
        result = asyncio.run(sql_exec.ainvoke({"sql": (
            "SELECT teamTricode, SUM(CAST(minutes AS DOUBLE)) AS total_minutes "
            "FROM silver_boxscores GROUP BY teamTricode "
            "ORDER BY teamTricode LIMIT 2")}))
    assert result["ok"] is True
    assert result["meta"]["mmss_cast_rewrites"] == ["minutes"]
    for row in result["rows"]:
        assert isinstance(row["total_minutes"], (int, float))
        assert row["total_minutes"] > 0
