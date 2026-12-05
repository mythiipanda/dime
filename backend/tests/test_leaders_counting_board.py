import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import coverage, store
from shared.tools import _core
from shared.tools.league import get_leaders


def _season():
    season = _core.current_season()
    assert season is not None
    return season


def _scrambled_ranks(count=32):
    return [(index * 7 + 3) % count for index in range(count)]


def _seed_counting_board(path, season):
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_leaders_pts (RANK INTEGER, PLAYER VARCHAR, "
            "TEAM VARCHAR, GP INTEGER, MIN DOUBLE, PTS INTEGER, "
            "PLAYER_ID INTEGER, TEAM_ID INTEGER, _source VARCHAR, "
            "_season VARCHAR, _fetched_at VARCHAR)"
        )
        rows = []
        for rank in _scrambled_ranks():
            rows.append(
                (rank + 1, f"Player {rank:02d}", "TST", 60, 1800.0,
                 2000 - rank * 10, 990000 + rank, 1610612700 + rank,
                 "nba_stats", season, "2026-12-01T00:00:00+00:00")
            )
        con.executemany(
            "INSERT INTO silver_leaders_pts VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            rows,
        )
    finally:
        con.close()


@pytest.fixture()
def counting_board(monkeypatch, tmp_path):
    path = tmp_path / "counting_board.duckdb"
    season = _season()
    _seed_counting_board(path, season)
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store._tables_cache.clear()
    store._pool_evict_all()
    store.warehouse_identity_cache_clear()
    coverage.coverage_cache_clear()
    yield season
    coverage.coverage_cache_clear()


def _names(result):
    return [row["PLAYER"] for row in result["rows"]]


def _expected_desc(count=32):
    return [f"Player {rank:02d}" for rank in range(count)]


def test_current_counting_board_desc_orders_before_cap_and_reports_truthfully(
    counting_board,
):
    result = get_leaders.invoke(
        {"stat_category": "PTS", "season": counting_board,
         "ranking_direction": "desc"}
    )
    assert result["ok"] is True
    assert _names(result) == _expected_desc()[:25]
    assert len(result["rows"]) == 25
    meta = result["meta"]
    assert meta["ranking_direction"] == "desc"
    assert meta["total_rows"] == 32
    assert meta["returned_rows"] == 25
    assert meta["row_cap"] == 25
    assert meta["capped"] is True
    assert "showing 25 of 32 rows" in meta["truncation_note"]
    assert all(set(row) == {
        "RANK", "PLAYER", "TEAM", "PTS", "GP", "MIN", "PTS_PER_GAME",
        "PLAYER_ID", "TEAM_ID", "PLAYER_NAME",
    } for row in result["rows"])
    assert meta["season"] == counting_board


def test_current_counting_board_asc_orders_before_cap_and_reports_truthfully(
    counting_board,
):
    result = get_leaders.invoke(
        {"stat_category": "PTS", "season": counting_board,
         "ranking_direction": "asc"}
    )
    assert result["ok"] is True
    assert _names(result) == list(reversed(_expected_desc()))[:25]
    assert len(result["rows"]) == 25
    meta = result["meta"]
    assert meta["ranking_direction"] == "asc"
    assert meta["total_rows"] == 32
    assert meta["returned_rows"] == 25
    assert meta["row_cap"] == 25
    assert meta["capped"] is True
    assert "truncation_note" in meta
