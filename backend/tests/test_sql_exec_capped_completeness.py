import asyncio
import sys

import pytest

import backend.shared.tools.sql_exec  # noqa: F401
sql_exec_mod = sys.modules["backend.shared.tools.sql_exec"]
sql_exec = sql_exec_mod.sql_exec
from backend.shared.tools.league import RERUN_ROW_CAP

SQL_OK = "SELECT PLAYER, PTS FROM silver_player_season"


def _fake_rerun(rows, capped=False, bytes_capped=False, total_rows=None):
    async def fake(query):
        return {
            "ok": True,
            "rows": rows,
            "columns": ["PLAYER", "PTS"],
            "capped": capped,
            "bytes_capped": bytes_capped,
            "total_rows": len(rows) if total_rows is None else total_rows,
            "ms": 5,
            "tables": ["silver_player_season"],
        }
    return fake


def _run(rows, capped=False, bytes_capped=False, total_rows=None):
    sql_exec_mod.rerun_sql = _fake_rerun(rows, capped, bytes_capped, total_rows)
    sql_exec_mod._get_warehouse_schema = lambda: (
        set(), {"silver_player_season": {"PLAYER": {}, "PTS": {}}})
    return asyncio.run(sql_exec.ainvoke({"sql": SQL_OK}))


_ORIG_RERUN = sql_exec_mod.rerun_sql
_ORIG_SCHEMA = sql_exec_mod._get_warehouse_schema


def teardown_module():
    sql_exec_mod.rerun_sql = _ORIG_RERUN
    sql_exec_mod._get_warehouse_schema = _ORIG_SCHEMA


ROWS = [{"PLAYER": "A", "PTS": 10}, {"PLAYER": "B", "PTS": 20}]


def test_uncapped_result_is_explicitly_complete():
    out = _run(ROWS)
    assert out["ok"] is True
    meta = out["meta"]
    assert meta["capped"] is False
    assert meta["bytes_capped"] is False
    assert meta["completeness"] == "complete"
    assert "truncation_note" not in meta
    assert meta["total_rows"] == len(ROWS)
    assert meta["row_cap"] == RERUN_ROW_CAP


def test_row_capped_result_carries_the_cap_explicitly():
    out = _run(ROWS, capped=True, total_rows=500)
    assert out["ok"] is True
    meta = out["meta"]
    assert meta["capped"] is True
    assert meta["completeness"] == "row_capped"
    assert meta["total_rows"] == 500
    assert meta["row_cap"] == RERUN_ROW_CAP
    assert out["row_count"] == len(ROWS)
    assert isinstance(meta["truncation_note"], str)
    assert str(RERUN_ROW_CAP) in meta["truncation_note"]
    assert "500" in meta["truncation_note"]


def test_bytes_capped_result_carries_the_cap_explicitly():
    out = _run(ROWS, capped=True, bytes_capped=True, total_rows=37)
    assert out["ok"] is True
    meta = out["meta"]
    assert meta["bytes_capped"] is True
    assert meta["completeness"] == "bytes_capped"
    assert meta["total_rows"] == 37
    note = meta["truncation_note"]
    assert "truncated" in note
    assert "37" in note


@pytest.mark.parametrize("bytes_capped", [False, True])
def test_capped_claim_never_disappears_when_cap_present(bytes_capped):
    capped = _run(ROWS, capped=True, bytes_capped=bytes_capped, total_rows=500)
    uncapped = _run(ROWS, capped=False)
    assert capped["meta"]["completeness"] != "complete"
    assert uncapped["meta"]["completeness"] == "complete"
    assert "truncation_note" in capped["meta"]
    assert "truncation_note" not in uncapped["meta"], (
        "an uncapped result carrying a truncation note is as wrong as a "
        "capped result missing one — the cap signal must be exact")
