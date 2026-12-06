import asyncio
import json
import sys

sys.path.insert(0, "backend")
import backend.shared.tools.sql_exec  # noqa: F401
from backend.shared.tools.league.sql_schema import RERUN_RESULT_BYTES, rerun_sql


def test_small_result_passes_through_uncapped():
    r = asyncio.run(rerun_sql(
        "SELECT player_name, pts FROM silver_hist_player_seasons WHERE season = 2025 LIMIT 5"))
    assert r["ok"] is True
    assert r.get("bytes_capped") is False
    assert len(r["rows"]) == 5


def test_wide_scan_truncates_within_byte_budget():
    r = asyncio.run(rerun_sql(
        "SELECT * FROM silver_hist_shots WHERE _season = '2025-26' AND team_tricode = 'OKC'"))
    assert r["ok"] is True
    assert r.get("bytes_capped") is True
    assert len(r["rows"]) < r["total_rows"]
    assert len(json.dumps(r["rows"], default=str)) <= RERUN_RESULT_BYTES * 2
    assert r["capped"] is True


def test_narrow_many_rows_unaffected():
    r = asyncio.run(rerun_sql(
        "SELECT game_id FROM silver_hist_shots WHERE _season = '2025-26' AND team_tricode = 'OKC'"))
    assert r["ok"] is True
    if len(json.dumps(r["rows"], default=str)) <= RERUN_RESULT_BYTES:
        assert r.get("bytes_capped") is False
