import sys
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.tools import possessions as possession_log

PBP_TABLE = "silver_hist_pbp"


def _derived_rows():
    return [
        {
            "possession_number": 1, "period": 1, "clock_in": "12:00",
            "clock_out": "11:37", "clock_in_sec": 720.0, "clock_out_sec": 697.0,
            "off_abbr": "ATL", "def_abbr": "BOS",
            "events": ["PERIOD-START", "TIP", "MISS3"], "points": 0,
            "wpa_delta": 0.001, "score_home_in": 0, "score_away_in": 0,
            "score_home_out": 0, "score_away_out": 0,
        },
        {
            "possession_number": 2, "period": 1, "clock_in": "7:42",
            "clock_out": "7:41", "clock_in_sec": 462.0, "clock_out_sec": 461.0,
            "off_abbr": "BOS", "def_abbr": "ATL",
            "events": ["MISS3", "TEAM-DREB"], "points": 0,
            "wpa_delta": -0.002, "score_home_in": 10, "score_away_in": 11,
            "score_home_out": 10, "score_away_out": 11,
        },
        {
            "possession_number": 3, "period": 2, "clock_in": "3:10",
            "clock_out": "3:00", "clock_in_sec": 190.0, "clock_out_sec": 180.0,
            "off_abbr": "BOS", "def_abbr": "ATL",
            "events": ["TIP", "MAKE2"], "points": 2,
            "wpa_delta": 0.01, "score_home_in": 81, "score_away_in": 80,
            "score_home_out": 83, "score_away_out": 80,
        },
    ]


@pytest.fixture()
def warehouse(monkeypatch, tmp_path):
    db = tmp_path / "wh.duckdb"
    monkeypatch.setattr(store, "DB_PATH", db)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    pbp = pl.DataFrame(
        [{"game_id": "0022400001", "action_type": "Jump Shot",
          "_season": "2024-25"}]
    )
    store.write_unit(PBP_TABLE, pbp, "2024-25", "nba_stats_pbp",
                     "game:0022400001", "game_id = ?", ["0022400001"])
    monkeypatch.setattr(
        "shared.possessions.derive_game_log",
        lambda rows, gid: (_derived_rows(), "3 possessions"))
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield db
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def test_orders_by_possession_number(warehouse):
    res = possession_log.get_possession_log.invoke({"game_id": "0022400001"})
    assert res["ok"] is True
    assert [r["possession_number"] for r in res["rows"]] == [1, 2, 3]
    assert res["meta"]["final_home"] == 83
    assert res["meta"]["final_away"] == 80
    assert res["rows"][0]["events"] == ["PERIOD-START", "TIP", "MISS3"]


def test_period_filter(warehouse):
    res = possession_log.get_possession_log.invoke(
        {"game_id": "0022400001", "period": 2})
    assert [r["possession_number"] for r in res["rows"]] == [3]


def test_clock_range_filter_is_inclusive(warehouse):
    res = possession_log.get_possession_log.invoke(
        {"game_id": "0022400001", "clock_range": "12:00-7:42"})
    assert [r["possession_number"] for r in res["rows"]] == [1, 2]


def test_empty_filter_match_is_ok_not_no_coverage(warehouse):
    res = possession_log.get_possession_log.invoke(
        {"game_id": "0022400001", "period": 3})
    assert res["ok"] is True
    assert res["rows"] == []
    assert "no possessions match" in res["meta"]["note"]


def test_bad_clock_range_is_honest_error(warehouse):
    res = possession_log.get_possession_log.invoke(
        {"game_id": "0022400001", "clock_range": "soon"})
    assert res["ok"] is False
    assert "M:SS-M:SS" in res["error"]


def test_no_coverage_refusal(warehouse):
    res = possession_log.get_possession_log.invoke({"game_id": "0022400002"})
    assert res["ok"] is False
    assert "0022400002" in res["error"]


def test_bad_game_id_is_honest_error(warehouse):
    res = possession_log.get_possession_log.invoke({"game_id": "abc"})
    assert res["ok"] is False
    assert "10-digit" in res["error"]
