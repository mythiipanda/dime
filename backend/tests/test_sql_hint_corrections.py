import pytest

from analyst.tools import sql_hints


@pytest.fixture(autouse=True)
def _columns(monkeypatch):
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_salaries": {"PLAYER_NAME": "text", "TEAM": "text",
                            "SALARY_2026_27": "numeric"},
        "silver_leaders_pts": {"PLAYER_NAME": "text", "PTS": "numeric"},
        "silver_advanced": {"PLAYER_NAME": "text", "NET_RATING": "numeric"},
        "silver_hist_shots": {"x_legacy": "numeric", "y_legacy": "numeric",
                              "shot_distance": "numeric", "season_type_id": "numeric"},
    })


def _fail(error):
    return {"tool": "sql_exec", "ok": False, "error": error}


def test_unknown_table_gets_similar_names():
    res = _fail('Catalog Error: Table with name "silver_salary" does not exist!')
    hint = sql_hints.schema_hint_for_sql_failure("select * from silver_salary", res)
    assert hint["unknown_tables"] == ["silver_salary"]
    assert "silver_salaries" in hint["similar_tables"]


def test_missing_column_gets_matches():
    res = _fail('Binder Error: Referenced column "PLAER_NAME" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure("select PLAER_NAME from silver_salaries", res)
    assert hint["missing_column"] == "PLAER_NAME"
    assert "silver_salaries.PLAYER_NAME" in hint["tables_with_column"]


def test_unbound_parameter_error_gets_inline_literal_fix():
    res = _fail("Binder Error: Values were not provided for parameter 1")
    hint = sql_hints.schema_hint_for_sql_failure(
        "select * from silver_salaries where TEAM = ?", res)
    fix = hint["parameter_error"]
    assert "raw SQL string" in fix["rule"]
    assert "literal" in fix["fix"]
    assert "sql_exec(" in fix["example"]


def test_syntax_error_extracts_offending_token_and_clause():
    sql = "select TEAM, SALARY_2026_27 from silver_salaries whre TEAM = 'BOS'"
    res = _fail('Parser Error: syntax error at or near "whre"')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    err = hint["syntax_error"]
    assert err["offending_token"] == "whre"
    assert "whre TEAM" in err["clause"]
    assert err["fix"]


def test_syntax_error_without_token_still_gives_fix():
    res = _fail('Parser Error: syntax error at or near "),"')
    hint = sql_hints.schema_hint_for_sql_failure("select a, from t", res)
    assert hint["syntax_error"]["offending_token"] == "),"


def test_success_returns_none():
    assert sql_hints.schema_hint_for_sql_failure(
        "select 1", {"ok": True}) is None


def test_unrelated_error_returns_none_when_no_match():
    res = _fail("out of memory")
    assert sql_hints.schema_hint_for_sql_failure("select 1", res) is None


def test_failure_on_constant_table_seeds_constants():
    res = _fail('Binder Error: Referenced column "LOCX" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(
        "select LOCX from silver_hist_shots where season_type_id = 2", res)
    assert "silver_hist_shots" in hint["table_constants"]
    assert "corner_3" in hint["table_constants"]["silver_hist_shots"]
    assert "season_type_id" in hint["table_constants"]["silver_hist_shots"]


def test_empty_result_seeds_columns_and_constants():
    res = {"tool": "sql_exec", "ok": True, "rows": [], "row_count": 0}
    hint = sql_hints.schema_hint_for_sql_empty(
        "select * from silver_hist_shots where season_type_id = 9", res)
    assert hint["empty_result"]
    assert "silver_hist_shots" in hint["referenced_tables"]
    assert "silver_hist_shots" in hint["table_constants"]


def test_empty_result_without_table_returns_none():
    res = {"tool": "sql_exec", "ok": True, "rows": [], "row_count": 0}
    assert sql_hints.schema_hint_for_sql_empty("select 1", res) is None


def test_nonempty_result_returns_none_for_empty_hint():
    res = {"tool": "sql_exec", "ok": True, "rows": [{"a": 1}], "row_count": 1}
    assert sql_hints.schema_hint_for_sql_empty(
        "select * from silver_hist_shots", res) is None


def test_silver_lineups_constants_document_measure_multiplex_and_group_columns():
    consts = sql_hints._TABLE_CONSTANTS["silver_lineups"]
    assert "MEASURE" in consts
    assert "advanced" in consts["MEASURE"]
    assert "GROUP_ID" in consts
    assert "no lineup_id" in consts["GROUP_ID"]
    assert "multiplexed" in consts["shape"]


def test_recurring_gamelog_schema_traps_carry_corrective_constants():
    hist = sql_hints._TABLE_CONSTANTS["silver_hist_gamelogs"]
    assert "no player_id" in hist["grain"]
    assert "silver_player_gamelogs" in hist["grain"]
    bbref = sql_hints._TABLE_CONSTANTS["silver_bbref_gamelogs_2024_25"]
    assert "no Team_Abbreviation" in bbref["grain"]
    assert "split_part" in bbref["MATCHUP"]
    box = sql_hints._TABLE_CONSTANTS["silver_boxscores"]
    assert "_season" in box["season"]
    assert "no season int" in box["season"]


def test_binder_error_collects_every_invalid_column_at_once():
    sql = ("select PLAYER_NAME, season_type, fga_total from silver_salaries "
           "where TEAM = 'ORL'")
    res = _fail('Binder Error: Referenced column "season_type" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    names = [entry["column"].lower() for entry in hint["unresolved_columns"]]
    assert "season_type" in names
    assert "fga_total" in names
    assert "player_name" not in names
    assert "team" not in names
    assert "fix_all_at_once" in hint


def test_unresolved_columns_spares_valid_queries_columns():
    sql = "select PLAYER_NAME, TEAM, SALARY_2026_27 from silver_salaries where TEAM = 'BOS'"
    res = _fail('Binder Error: Referenced column "zzz" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql + " and zzz = 1", res)
    names = [entry["column"].lower() for entry in hint["unresolved_columns"]]
    assert names == ["zzz"]


def test_unresolved_columns_case_insensitive_and_alias_aware():
    sql = ("select s.player_name, s.nope from silver_salaries s")
    res = _fail('Binder Error: Referenced column "nope" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    entries = hint["unresolved_columns"]
    assert len(entries) == 1
    assert entries[0]["column"] == "nope"
    assert entries[0]["not_in_table"] == "silver_salaries"


def test_unresolved_columns_excludes_select_aliases_and_ctes():
    sql = ("with x as (select PLAYER_NAME as a, TEAM as b from silver_salaries) "
           "select a, b, zzz from x")
    res = _fail('Binder Error: Referenced column "zzz" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    if "unresolved_columns" in hint:
        names = [entry["column"].lower() for entry in hint["unresolved_columns"]]
        assert "a" not in names
        assert "b" not in names


def test_single_invalid_column_does_not_preach_batch_rewrite():
    sql = "select shot_made_flag from silver_hist_shots"
    res = _fail('Binder Error: Referenced column "shot_made_flag" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    assert "unresolved_columns" in hint
    assert "fix_all_at_once" not in hint


def test_close_column_matches_do_not_prefer_single_letter_prefix_noise(monkeypatch):
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_team_ratings": {"W": "numeric"},
        "silver_standings": {"WINS": "numeric"},
    })
    res = _fail('Binder Error: Referenced column "winz" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure("select winz from silver_standings", res)
    assert hint["tables_with_column"] == ["silver_standings.WINS"]


def test_table_qualified_close_matches_keep_exact_catalog_case():
    sql = "select s.player_nme from silver_salaries s"
    res = _fail('Binder Error: Referenced column "player_nme" not found in FROM clause!')
    hint = sql_hints.schema_hint_for_sql_failure(sql, res)
    entry = hint["unresolved_columns"][0]
    assert entry["not_in_table"] == "silver_salaries"
    assert entry["close_matches"] == ["PLAYER_NAME"]


def test_table_candidates_ignore_shared_silver_prefix_noise(monkeypatch):
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_player_dimension": {"player_name": "text"},
        "silver_player_gamelogs": {"player_id": "text"},
        "silver_standings": {"TEAM": "text"},
        "silver_advanced": {"PLAYER_NAME": "text"},
    })
    res = _fail('Catalog Error: Table with name "silver_player_dimensio" does not exist!')
    hint = sql_hints.schema_hint_for_sql_failure("select * from silver_player_dimensio", res)
    assert hint["similar_tables"] == ["silver_player_dimension"]


def test_genuinely_unknown_table_gets_no_noisy_catalog_dump(monkeypatch):
    monkeypatch.setattr(sql_hints, "_warehouse_columns", lambda: {
        "silver_player_dimension": {"player_name": "text"},
        "silver_standings": {"TEAM": "text"},
    })
    res = _fail('Catalog Error: Table with name "zzzqqq" does not exist!')
    hint = sql_hints.schema_hint_for_sql_failure("select * from zzzqqq", res)
    assert hint["unknown_tables"] == ["zzzqqq"]
    assert hint["similar_tables"] == []
    assert "declared_tables" not in hint


def _ok():
    return {"tool": "sql_exec", "ok": True, "rows": [{"a": 1}], "row_count": 1}


def test_grain_warning_fires_on_unfiltered_hist_lineups_aggregation():
    sql = "SELECT team_abbreviation, SUM(min) FROM silver_hist_lineups GROUP BY team_abbreviation"
    warning = sql_hints.grain_warning_for_sql(sql, _ok())
    assert warning is not None
    assert "measure_type" in warning["grain_warning"][0]


def test_grain_warning_silent_on_canonical_hist_lineups_slice():
    sql = ("SELECT team_abbreviation, SUM(min) FROM silver_hist_lineups "
           "WHERE measure_type='advanced' AND per_mode='totals' GROUP BY team_abbreviation")
    assert sql_hints.grain_warning_for_sql(sql, _ok()) is None


def test_grain_warning_fires_on_dashboard_lineups_without_group_set():
    sql = ("SELECT GROUP_NAME, MIN, POSS FROM silver_lineups "
           "WHERE TEAM_ABBREVIATION='DEN' GROUP BY GROUP_NAME, MIN, POSS")
    warning = sql_hints.grain_warning_for_sql(sql, _ok())
    assert warning is not None
    assert "GROUP_SET" in warning["grain_warning"][0]


def test_grain_warning_spares_schema_probes():
    sql = "SELECT DISTINCT _season FROM silver_lineups ORDER BY _season DESC"
    assert sql_hints.grain_warning_for_sql(sql, _ok()) is None


def test_grain_warning_fires_on_boxscore_minutes_math():
    sql = "SELECT PLAYER_ID, SUM(minutes) FROM silver_boxscores GROUP BY PLAYER_ID"
    warning = sql_hints.grain_warning_for_sql(sql, _ok())
    assert warning is not None
    assert "MM:SS" in warning["grain_warning"][0]


def test_grain_warning_never_fires_on_failed_queries():
    sql = "SELECT SUM(min) FROM silver_hist_lineups"
    assert sql_hints.grain_warning_for_sql(sql, {"ok": False, "error": "x"}) is None


def _empty():
    return {"tool": "sql_exec", "ok": True, "rows": [], "row_count": 0}


def test_empty_result_name_filter_gets_diacritic_recipe():
    sql = "SELECT * FROM silver_salaries WHERE PLAYER_NAME LIKE '%Jokic%'"
    hint = sql_hints.schema_hint_for_sql_empty(sql, _empty())
    assert hint is not None
    assert "name_matching" in hint
    assert "Jokić" in hint["name_matching"]["why_empty"]
    assert "%joki%" in hint["name_matching"]["recipe"]
    assert "case-sensitive LIKE" in hint["name_matching"]["why_empty"]


def test_empty_result_ilike_usage_drops_case_note():
    sql = "SELECT * FROM silver_salaries WHERE PLAYER_NAME ILIKE '%jokic%'"
    hint = sql_hints.schema_hint_for_sql_empty(sql, _empty())
    assert hint is not None
    assert "name_matching" in hint
    assert "case-sensitive LIKE" not in hint["name_matching"]["why_empty"]


def test_empty_result_non_name_filters_skip_name_matching():
    sql = "SELECT * FROM silver_salaries WHERE TEAM = 'ZZZ'"
    hint = sql_hints.schema_hint_for_sql_empty(sql, _empty())
    if hint is not None:
        assert "name_matching" not in hint


def test_empty_result_exact_name_equality_gets_recipe():
    sql = "SELECT * FROM silver_salaries WHERE PLAYER_NAME = 'Nikola Jokic'"
    hint = sql_hints.schema_hint_for_sql_empty(sql, _empty())
    assert hint is not None
    assert "name_matching" in hint
