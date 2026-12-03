import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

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
    assert scope["note"] == NOTE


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
