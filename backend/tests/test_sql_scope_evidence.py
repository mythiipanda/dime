import asyncio
import json


from shared.tools.scope_evidence import scope_evidence_meta

NOTE = "Syntactic echo of executed SQL, not proof the scope matches the ask."


def test_simple_where_and_limit_extracted():
    scope = scope_evidence_meta(
        "SELECT PLAYER, PTS FROM silver_player_season "
        "WHERE season = 2024 AND gp >= 20 LIMIT 25")
    assert scope["status"] == "ok"
    assert scope["basis"] == "executed_sql_syntax"
    assert scope["where"] == "season = 2024 AND gp >= 20"
    assert scope["limit"] == 25
    assert "having" not in scope
    assert "nested_scope" not in scope
    assert scope["season_constraints"] == [{
        "clause": "where",
        "operator": "eq",
        "table": "silver_player_season",
        "column": "season",
        "literal": 2024,
    }]
    assert scope["note"] == NOTE


def test_single_element_in_extracts_season_constraint():
    scope = scope_evidence_meta(
        "SELECT player_id, PTS FROM silver_hist_player_seasons "
        "WHERE season IN (2026) AND gp > 10")
    assert scope["season_constraints"] == [{
        "clause": "where",
        "operator": "in_single",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "literal": 2026,
    }]


def test_qualified_alias_resolves_season_constraint_table():
    scope = scope_evidence_meta(
        "SELECT h.player_id FROM silver_hist_player_seasons h "
        "WHERE h.season = 2026")
    assert scope["season_constraints"][0]["table"] == "silver_hist_player_seasons"
    assert scope["season_constraints"][0]["column"] == "season"


def test_contradictory_simple_filters_remain_structured():
    scope = scope_evidence_meta(
        "SELECT player_id FROM silver_hist_player_seasons "
        "WHERE season = 2026 AND season = 2027")
    assert [item["literal"] for item in scope["season_constraints"]] == [2026, 2027]


def test_multi_value_in_is_not_a_uniform_constraint():
    scope = scope_evidence_meta(
        "SELECT player_id FROM silver_hist_player_seasons "
        "WHERE season IN (2026, 2027)")
    assert "season_constraints" not in scope
    assert "multi_value_in" in scope["season_constraint_reasons"]


def test_or_predicate_blocks_uniform_constraint_extraction():
    scope = scope_evidence_meta(
        "SELECT player_id FROM silver_hist_player_seasons "
        "WHERE season = 2026 OR player_id = 42")
    assert "season_constraints" not in scope
    assert "or_predicate" in scope["season_constraint_reasons"]


def test_cte_outer_filter_traces_to_base_season_column():
    scope = scope_evidence_meta(
        "WITH eligible AS (SELECT player_id, season FROM silver_hist_player_seasons) "
        "SELECT player_id FROM eligible WHERE season = 2026")
    assert scope["season_constraints"] == [{
        "clause": "where",
        "operator": "eq",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "literal": 2026,
    }]
    assert scope["season_lineage"]["status"] == "traced"
    assert scope["season_lineage"]["sources"] == [{
        "id": "s1",
        "table": "silver_hist_player_seasons",
        "alias": "silver_hist_player_seasons",
    }]
    assert scope["season_lineage"]["constraints"] == [{
        "clause": "where",
        "operator": "eq",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "literal": 2026,
        "source": "s1",
    }]


def test_join_filter_traces_driving_alias_without_covering_joined_alias():
    scope = scope_evidence_meta(
        "SELECT h.player_id FROM silver_hist_player_seasons h "
        "JOIN silver_hist_player_seasons x ON x.player_id = h.player_id "
        "WHERE h.season = 2026")
    assert scope["season_constraints"] == [{
        "clause": "where",
        "operator": "eq",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "literal": 2026,
    }]
    assert scope["season_lineage"]["status"] == "traced"
    assert scope["season_lineage"]["sources"] == [
        {"id": "s1", "table": "silver_hist_player_seasons", "alias": "h"},
        {"id": "s2", "table": "silver_hist_player_seasons", "alias": "x"},
    ]
    assert scope["season_lineage"]["constraints"] == [{
        "clause": "where",
        "operator": "eq",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "literal": 2026,
        "source": "s1",
    }]


def test_having_is_separate_from_where():
    scope = scope_evidence_meta(
        "SELECT TEAM, COUNT(*) AS n FROM silver_player_season "
        "WHERE season = 2024 GROUP BY TEAM HAVING COUNT(*) >= 20")
    assert scope["status"] == "ok"
    assert scope["where"] == "season = 2024"
    assert scope["having"] == "COUNT(*) >= 20"


def test_absent_where_invents_no_filter():
    scope = scope_evidence_meta(
        "SELECT PLAYER FROM silver_player_season LIMIT 5")
    assert scope["status"] == "ok"
    assert "where" not in scope
    assert "having" not in scope
    assert scope["limit"] == 5


def test_cte_marks_nested_scope_but_keeps_outer_where():
    scope = scope_evidence_meta(
        "WITH eligible AS (SELECT PLAYER FROM silver_player_season WHERE gp >= 20) "
        "SELECT PLAYER FROM eligible WHERE season = 2024")
    assert scope["status"] == "partial"
    assert scope["nested_scope"] == ["cte"]
    assert scope["where"] == "season = 2024"


def test_derived_subquery_marks_nested_scope_but_keeps_outer_where():
    scope = scope_evidence_meta(
        "SELECT PLAYER FROM (SELECT PLAYER FROM silver_player_season WHERE gp >= 20) AS eligible "
        "WHERE season = 2024")
    assert scope["status"] == "partial"
    assert scope["nested_scope"] == ["subquery"]
    assert scope["where"] == "season = 2024"


def test_exists_subquery_marks_nested_subquery_scope():
    scope = scope_evidence_meta(
        "SELECT PLAYER FROM silver_player_season "
        "WHERE EXISTS (SELECT 1 FROM silver_boxscores "
        "WHERE silver_boxscores.PLAYER_ID = silver_player_season.PLAYER_ID)")
    assert scope["status"] == "partial"
    assert scope["nested_scope"] == ["subquery"]
    assert scope["where"].startswith("EXISTS")


def test_set_operation_does_not_pretend_branch_where_is_outer_scope():
    scope = scope_evidence_meta(
        "SELECT PLAYER FROM silver_player_season WHERE season = 2023 "
        "UNION ALL SELECT PLAYER FROM silver_player_season WHERE season = 2024 LIMIT 7")
    assert scope["status"] == "partial"
    assert scope["nested_scope"] == ["set_operation"]
    assert "where" not in scope
    assert scope["limit"] == 7


def test_parse_failure_is_unavailable():
    scope = scope_evidence_meta("SELECT WHERE WHERE %%%")
    assert scope["status"] == "unavailable"
    assert scope["basis"] == "executed_sql_syntax"
    assert scope["reason"] == "parse_failure"
    assert "where" not in scope
    assert scope["note"] == NOTE


def test_long_where_is_explicitly_truncated_and_partial():
    predicate = " OR ".join(f"PLAYER_ID = {1000 + index}" for index in range(40))
    scope = scope_evidence_meta(
        f"SELECT PLAYER FROM silver_player_season WHERE {predicate}")
    assert scope["status"] == "partial"
    assert scope["where_truncated"] is True
    assert scope["where_chars"] > 160
    assert len(scope["where"]) == 160
    assert scope["where"].endswith("…")
    assert "clause_truncated" in scope["partial_reasons"]


def test_non_literal_limit_is_echoed_without_numeric_claim():
    scope = scope_evidence_meta("SELECT PLAYER FROM silver_player_season LIMIT 10 + 5")
    assert scope["status"] == "partial"
    assert "limit" not in scope
    assert scope["limit_sql"] == "10 + 5"
    assert "non_literal_limit" in scope["partial_reasons"]


def test_unsupported_root_shape_is_partial_not_ok():
    scope = scope_evidence_meta("VALUES (1), (2)")
    assert scope["status"] == "partial"
    assert "unsupported_root" in scope["partial_reasons"]
    assert "where" not in scope


def test_multiple_statements_are_unavailable():
    scope = scope_evidence_meta("SELECT 1; SELECT 2")
    assert scope["status"] == "unavailable"
    assert scope["reason"] == "multiple_statements"


def test_scope_payload_stays_compact_and_json_deterministic():
    scope = scope_evidence_meta(
        "SELECT PLAYER FROM silver_player_season WHERE season = 2024 LIMIT 5")
    assert json.dumps(scope, sort_keys=True) == json.dumps(scope_evidence_meta(
        "SELECT PLAYER FROM silver_player_season WHERE season = 2024 LIMIT 5"), sort_keys=True)
    assert len(json.dumps(scope)) < 800


def test_sql_exec_meta_scope_uses_final_executed_sql(monkeypatch):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["PLAYER"],
            "rows": [{"PLAYER": "A"}],
            "tables": ["silver_player_season"],
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), {
        "silver_player_season": {
            "season": {"type": "BIGINT"},
            "PLAYER": {"type": "VARCHAR"},
        }
    }))
    result = asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": (
        "SELECT PLAYER FROM silver_player_season WHERE season = '2023-24'")}))
    assert result["ok"] is True
    assert result["meta"]["season_literal_rewrites"] == ["season"]
    assert result["meta"]["scope"]["status"] == "ok"
    assert result["meta"]["scope"]["where"] == "season = 2024"
    assert "2023-24" in result["sql"]
    assert result["meta"]["total_rows"] == 1


def _fake_sql_exec(monkeypatch, sql, schema_columns, schema_tables=None, result_tables=None):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")
    if schema_tables is None:
        schema_tables = {"silver_hist_player_seasons": schema_columns}
    result_tables = list(result_tables or schema_tables)

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["player_id", "PTS"],
            "rows": [{"player_id": 42, "PTS": 30.1}],
            "tables": result_tables,
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), schema_tables))
    return asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": sql}))


def test_sql_exec_certifies_end_year_uniform_scope_without_changing_rows(monkeypatch):
    result = _fake_sql_exec(
        monkeypatch,
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026",
        {
            "season": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
            "PTS": {"type": "DOUBLE"},
        })
    assert result["ok"] is True
    assert result["columns"] == ["player_id", "PTS"]
    assert result["rows"] == [{"player_id": 42, "PTS": 30.1}]
    assert result["meta"]["scope"]["uniform_season"] == {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
    }


def test_sql_exec_certifies_single_element_in_scope(monkeypatch):
    result = _fake_sql_exec(
        monkeypatch,
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season IN (2026)",
        {
            "season": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
            "PTS": {"type": "DOUBLE"},
        })
    assert result["meta"]["scope"]["uniform_season"]["season_label"] == "2025-26"
    assert result["meta"]["scope"]["uniform_season"]["operator"] == "in_single"


def test_sql_exec_does_not_certify_contradictory_or_multi_season_scope(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    for sql in (
        "SELECT player_id, PTS FROM silver_hist_player_seasons",
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026 AND season = 2027",
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season IN (2026, 2027)",
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026 OR player_id = 42",
    ):
        result = _fake_sql_exec(monkeypatch, sql, schema)
        assert "uniform_season" not in result["meta"]["scope"]
        assert result["meta"]["scope"]["season_lineage"]["status"] == "unknown"


def test_sql_exec_does_not_certify_unknown_season_encoding(monkeypatch):
    result = _fake_sql_exec(
        monkeypatch,
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season_year = 2026",
        {
            "season_year": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
            "PTS": {"type": "DOUBLE"},
        })
    assert "uniform_season" not in result["meta"]["scope"]


def test_sql_exec_certifies_cte_outer_and_inner_season_lineage(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    expected = {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
    }
    for sql in (
        "WITH eligible AS (SELECT player_id, PTS, season FROM silver_hist_player_seasons) SELECT player_id, PTS FROM eligible WHERE season = 2026",
        "WITH eligible AS (SELECT player_id, PTS, season FROM silver_hist_player_seasons WHERE season = 2026) SELECT player_id, PTS FROM eligible",
        "WITH eligible AS (SELECT player_id, PTS, season AS yr FROM silver_hist_player_seasons) SELECT player_id, PTS FROM eligible WHERE yr = 2026",
    ):
        result = _fake_sql_exec(monkeypatch, sql, schema)
        assert result["meta"]["scope"]["uniform_season"] == expected
        assert result["meta"]["scope"]["season_lineage"]["status"] == "certified_uniform"
        assert "reason" not in result["meta"]["scope"]["season_lineage"]


def test_sql_exec_certifies_join_lineage_only_when_joined_season_is_bound(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    positive = _fake_sql_exec(
        monkeypatch,
        "SELECT h.player_id, h.PTS FROM silver_hist_player_seasons h "
        "JOIN silver_hist_player_seasons x ON x.player_id = h.player_id AND x.season = h.season "
        "WHERE h.season = 2026",
        schema)
    assert positive["meta"]["scope"]["uniform_season"] == {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
        "constraint_count": 2,
    }
    assert positive["meta"]["scope"]["season_lineage"]["status"] == "certified_uniform"

    negative = _fake_sql_exec(
        monkeypatch,
        "SELECT h.player_id, h.PTS FROM silver_hist_player_seasons h "
        "JOIN silver_hist_player_seasons x ON x.player_id = h.player_id "
        "WHERE h.season = 2026",
        schema)
    assert "uniform_season" not in negative["meta"]["scope"]
    assert negative["meta"]["scope"]["season_lineage"]["status"] == "unknown"
    assert negative["meta"]["scope"]["season_lineage"]["reason"] == "unconstrained_source:silver_hist_player_seasons"


def test_sql_exec_certifies_union_lineage_only_when_every_branch_agrees(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    positive = _fake_sql_exec(
        monkeypatch,
        "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026 "
        "UNION ALL SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026",
        schema)
    assert positive["meta"]["scope"]["uniform_season"] == {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
        "constraint_count": 2,
    }
    assert positive["meta"]["scope"]["season_lineage"]["status"] == "certified_uniform"

    for sql, reason in (
        (
            "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026 "
            "UNION ALL SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2027",
            "mixed_source_seasons",
        ),
        (
            "SELECT player_id, PTS FROM silver_hist_player_seasons WHERE season = 2026 "
            "UNION ALL SELECT player_id, PTS FROM silver_hist_player_seasons",
            "unconstrained_source:silver_hist_player_seasons",
        ),
    ):
        result = _fake_sql_exec(monkeypatch, sql, schema)
        assert "uniform_season" not in result["meta"]["scope"]
        assert result["meta"]["scope"]["season_lineage"]["status"] == "unknown"
        assert result["meta"]["scope"]["season_lineage"]["reason"] == reason


def test_sql_exec_certifies_outer_filter_over_union_branch_lineage(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    result = _fake_sql_exec(
        monkeypatch,
        "SELECT player_id, PTS FROM ("
        "SELECT player_id, PTS, season FROM silver_hist_player_seasons "
        "UNION ALL SELECT player_id, PTS, season FROM silver_hist_player_seasons"
        ") u WHERE u.season = 2026",
        schema)
    assert result["meta"]["scope"]["uniform_season"] == {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
        "constraint_count": 2,
    }
    assert result["meta"]["scope"]["season_lineage"]["status"] == "certified_uniform"


def test_sql_exec_constant_season_projection_is_typed_unknown_not_proof(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    result = _fake_sql_exec(
        monkeypatch,
        "WITH eligible AS (SELECT player_id, PTS, 2026 AS season FROM silver_hist_player_seasons) "
        "SELECT player_id, PTS FROM eligible WHERE season = 2026",
        schema)
    assert "uniform_season" not in result["meta"]["scope"]
    assert result["meta"]["scope"]["season_lineage"]["status"] == "unknown"
    assert result["meta"]["scope"]["season_lineage"]["reason"] == "expression_output_lineage_unknown"


def test_union_scope_constraints_keep_branch_source_identity():
    scope = scope_evidence_meta(
        "SELECT player_id FROM silver_hist_player_seasons WHERE season = 2026 "
        "UNION ALL SELECT player_id FROM silver_hist_player_seasons WHERE season = 2027")
    assert scope["season_constraints"] == [
        {
            "clause": "where",
            "operator": "eq",
            "table": "silver_hist_player_seasons",
            "column": "season",
            "literal": 2026,
        },
        {
            "clause": "where",
            "operator": "eq",
            "table": "silver_hist_player_seasons",
            "column": "season",
            "literal": 2027,
        },
    ]
    assert scope["season_lineage"]["status"] == "traced"
    assert [item["source"] for item in scope["season_lineage"]["constraints"]] == ["s1", "s2"]
    assert [item["literal"] for item in scope["season_lineage"]["constraints"]] == [2026, 2027]


def test_sql_exec_certifies_direct_season_output_through_cte(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    result = _fake_sql_exec(
        monkeypatch,
        "WITH eligible AS (SELECT player_id, PTS, season FROM silver_hist_player_seasons) "
        "SELECT season, player_id, PTS FROM eligible",
        schema)
    assert result["meta"]["scope"]["season_lineage"]["output_columns"] == [{
        "column": "season",
        "status": "certified",
        "refs": [{"source": "s1", "column": "season"}],
        "table": "silver_hist_player_seasons",
        "source_column": "season",
        "encoding": "end_year_numeric",
    }]


def test_sql_exec_certifies_direct_season_output_across_union_branches(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    result = _fake_sql_exec(
        monkeypatch,
        "SELECT season, player_id, PTS FROM silver_hist_player_seasons "
        "UNION ALL SELECT season, player_id, PTS FROM silver_hist_player_seasons",
        schema)
    assert result["meta"]["scope"]["season_lineage"]["output_columns"] == [{
        "column": "season",
        "status": "certified",
        "refs": [
            {"source": "s1", "column": "season"},
            {"source": "s2", "column": "season"},
        ],
        "table": "silver_hist_player_seasons",
        "source_column": "season",
        "encoding": "end_year_numeric",
    }]


def test_sql_exec_constant_season_output_column_is_typed_unknown(monkeypatch):
    schema = {
        "season": {"type": "BIGINT"},
        "player_id": {"type": "BIGINT"},
        "PTS": {"type": "DOUBLE"},
    }
    result = _fake_sql_exec(
        monkeypatch,
        "WITH eligible AS (SELECT player_id, PTS, '2025-26' AS season FROM silver_hist_player_seasons) "
        "SELECT season, player_id, PTS FROM eligible",
        schema)
    assert result["meta"]["scope"]["season_lineage"]["output_columns"] == [{
        "column": "season",
        "status": "unknown",
        "reason": "expression_output_lineage_unknown",
    }]


def test_sql_exec_star_passthrough_preserves_season_output_lineage(monkeypatch):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["season", "player_id", "PTS"],
            "rows": [{"season": 2026, "player_id": 42, "PTS": 30.1}],
            "tables": ["silver_hist_player_seasons"],
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), {
        "silver_hist_player_seasons": {
            "season": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
            "PTS": {"type": "DOUBLE"},
        }
    }))
    result = asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": (
        "WITH eligible AS (SELECT * FROM silver_hist_player_seasons) SELECT * FROM eligible")}))
    assert result["meta"]["scope"]["season_lineage"]["output_columns"] == [{
        "column": "season",
        "status": "certified",
        "refs": [{"source": "s1", "column": "season"}],
        "wildcard": True,
        "table": "silver_hist_player_seasons",
        "source_column": "season",
        "encoding": "end_year_numeric",
    }]


def test_sql_exec_union_constant_or_seasonless_branch_is_typed_unknown(monkeypatch):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["player_id"],
            "rows": [{"player_id": 42}],
            "tables": ["silver_hist_player_seasons", "silver_player_season"],
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), {
        "silver_hist_player_seasons": {
            "season": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
        },
        "silver_player_season": {
            "PLAYER": {"type": "VARCHAR"},
            "player_id": {"type": "BIGINT"},
        },
    }))
    for sql, reason in (
        (
            "SELECT player_id FROM silver_hist_player_seasons WHERE season = 2026 UNION ALL SELECT 999",
            "unscoped_row_lineage",
        ),
        (
            "SELECT player_id FROM silver_hist_player_seasons WHERE season = 2026 UNION ALL SELECT player_id FROM silver_player_season",
            "seasonless_row_lineage",
        ),
    ):
        result = asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": sql}))
        assert "uniform_season" not in result["meta"]["scope"]
        assert result["meta"]["scope"]["season_lineage"]["status"] == "unknown"
        assert result["meta"]["scope"]["season_lineage"]["reason"] == reason


def test_sql_exec_resolves_unqualified_join_filter_when_only_one_source_has_column(monkeypatch):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["player_id"],
            "rows": [{"player_id": 42}],
            "tables": ["silver_hist_player_seasons", "silver_player_season"],
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), {
        "silver_hist_player_seasons": {
            "season": {"type": "BIGINT"},
            "player_id": {"type": "BIGINT"},
        },
        "silver_player_season": {
            "PLAYER": {"type": "VARCHAR"},
            "player_id": {"type": "BIGINT"},
        },
    }))
    result = asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": (
        "SELECT h.player_id FROM silver_hist_player_seasons h "
        "JOIN silver_player_season x ON x.player_id = h.player_id WHERE season = 2026")}))
    assert result["meta"]["scope"]["uniform_season"] == {
        "season_label": "2025-26",
        "basis": "enforced_sql_filter",
        "table": "silver_hist_player_seasons",
        "column": "season",
        "encoding": "end_year_numeric",
        "operator": "eq",
    }
    assert result["meta"]["scope"]["season_lineage"]["status"] == "certified_uniform"


def test_sql_exec_missing_declared_season_schema_is_typed_unknown(monkeypatch):
    import importlib
    sql_exec_module = importlib.import_module("shared.tools.sql_exec")

    async def fake_rerun(query):
        return {
            "tool": "rerun_sql",
            "ok": True,
            "columns": ["player_id"],
            "rows": [{"player_id": 42}],
            "tables": ["silver_hist_player_seasons"],
            "sql": query,
            "capped": False,
            "total_rows": 1,
            "ms": 1,
        }

    monkeypatch.setattr(sql_exec_module, "rerun_sql", fake_rerun)
    monkeypatch.setattr(sql_exec_module, "_get_warehouse_schema", lambda: (set(), {
        "silver_hist_player_seasons": {"player_id": {"type": "BIGINT"}}
    }))
    result = asyncio.run(sql_exec_module.sql_exec.ainvoke({"sql": (
        "SELECT player_id FROM silver_hist_player_seasons WHERE season = 2026")}))
    assert "uniform_season" not in result["meta"]["scope"]
    assert result["meta"]["scope"]["season_lineage"]["status"] == "unknown"
    assert result["meta"]["scope"]["season_lineage"]["reason"] == "missing_season_schema"
