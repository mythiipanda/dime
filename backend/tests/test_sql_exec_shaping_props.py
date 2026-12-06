import asyncio
import copy
import json
import sys

from hypothesis import given, settings, strategies as st

sys.path.insert(0, "backend")
import backend.shared.tools.sql_exec  # noqa: F401
sql_exec_mod = sys.modules["backend.shared.tools.sql_exec"]
sql_exec = sql_exec_mod.sql_exec
from backend.shared.tools.league import RERUN_ROW_CAP, RERUN_TIMEOUT_S

EX = dict(max_examples=20, deadline=None, derandomize=True)

rows_arb = st.lists(
    st.fixed_dictionaries({
        "PLAYER": st.text(alphabet=st.characters(whitelist_categories=("L",)), max_size=15),
        "PTS": st.one_of(st.integers(min_value=0, max_value=60), st.floats(min_value=0, max_value=60, allow_nan=False, allow_infinity=False)),
    }),
    max_size=30,
)


def _fake_rerun(rows, capped=False, tables=None):
    async def fake(query):
        return {
            "ok": True,
            "rows": rows,
            "columns": ["PLAYER", "PTS"] if rows or True else [],
            "capped": capped,
            "total_rows": len(rows) * 3 if capped else len(rows),
            "ms": 5,
            "tables": tables or [],
        }
    return fake


def _run(sql, _unused, rows, capped=False, tables=None):
    sql_exec_mod.rerun_sql = _fake_rerun(rows, capped, tables)
    sql_exec_mod._get_warehouse_schema = lambda: (set(), {"silver_player_season": {"PLAYER": {}, "PTS": {}}, "silver_lineups": {"MIN": {}}})
    return asyncio.run(sql_exec.ainvoke({"sql": sql}))


SQL_OK = "SELECT PLAYER, PTS FROM silver_player_season"

_ORIG_RERUN = sql_exec_mod.rerun_sql
_ORIG_SCHEMA = sql_exec_mod._get_warehouse_schema


def teardown_module():
    sql_exec_mod.rerun_sql = _ORIG_RERUN
    sql_exec_mod._get_warehouse_schema = _ORIG_SCHEMA


@given(rows=rows_arb, capped=st.booleans())
@settings(**EX)
def test_rows_never_mutated_and_counts_consistent(rows, capped):
    snapshot = copy.deepcopy(rows)
    out = _run(SQL_OK, None, rows, capped)
    if out.get("ok") is not True:
        return
    assert out["rows"] == snapshot
    assert len(out["rows"]) == len(rows)
    assert out["row_count"] == len(rows)
    assert out["meta"]["empty_observation"] is (len(rows) == 0)
    assert rows == snapshot


@given(rows=rows_arb, capped=st.booleans())
@settings(**EX)
def test_truncation_notice_exactly_when_capped(rows, capped):
    out = _run(SQL_OK, None, rows, capped)
    if out.get("ok") is not True:
        return
    note = out["meta"].get("truncation_note")
    if capped:
        assert isinstance(note, str) and len(note) > 0
        assert str(RERUN_ROW_CAP) in note
        assert "truncated cohort" in note
        assert len(note) < 1200
    else:
        assert note is None


@given(rows=rows_arb)
@settings(**EX)
def test_success_results_never_carry_error_keys_and_meta_constants(rows):
    out = _run(SQL_OK, None, rows)
    if out.get("ok") is not True:
        return
    assert "error" not in out
    assert out["meta"]["row_cap"] == RERUN_ROW_CAP
    assert out["meta"]["timeout_s"] == RERUN_TIMEOUT_S
    assert out["meta"]["capped"] is False
    assert out["meta"]["total_rows"] == len(rows)


@given(rows=rows_arb, capped=st.booleans())
@settings(**EX)
def test_shaping_is_deterministic(rows, capped):
    out1 = _run(SQL_OK, None, rows, capped)
    out2 = _run(SQL_OK, None, rows, capped)
    assert out1 == out2


@given(rows=rows_arb, capped=st.booleans())
@settings(**EX)
def test_scope_digest_shape_is_bounded_and_row_independent(rows, capped):
    out = _run(SQL_OK, None, rows, capped)
    if out.get("ok") is not True:
        return
    scope = out["meta"]["scope"]
    assert scope == {
        "status": "ok",
        "basis": "executed_sql_syntax",
        "note": "Syntactic echo of executed SQL, not proof the scope matches the ask.",
    }
    assert len(json.dumps(scope)) < 800


@given(sql=st.sampled_from(["", "   ", "x" * 32001, "\n\t"]))
@settings(**EX)
def test_degenerate_sql_fails_deterministically_without_warehouse(sql):
    out1 = _run(sql, None, rows_arb.example() if False else [])
    out2 = _run(sql, None, [])
    assert out1.get("ok") is False
    assert "error" in out1
    assert out1 == out2
    assert "rows" not in out1 or not out1["rows"]


@given(rows=rows_arb)
@settings(**EX)
def test_capped_results_report_total_rows_at_least_returned(rows):
    out = _run(SQL_OK, None, rows, capped=True)
    if out.get("ok") is not True:
        return
    assert out["meta"]["capped"] is True
    assert out["meta"]["total_rows"] >= len(rows)


@given(rows=rows_arb, tables=st.lists(st.sampled_from(["silver_player_season", "silver_lineups", "silver_unknown_xyz"]), max_size=2))
@settings(**EX)
def test_annotation_keys_present_and_schema_bounded(rows, tables):
    out = _run(SQL_OK, None, rows, tables=tables)
    if out.get("ok") is not True:
        return
    assert "season_semantics" in out
    assert "declared_column_semantics" in out
    sem = out["season_semantics"]
    for key in ("tables", "query_attribution", "season_columns", "resolved_labels", "ambiguities", "contradictions"):
        assert key in sem
    import json as _json
    assert len(_json.dumps(out["declared_column_semantics"])) < 20000
