import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store as _store
from shared.tools.league.leaders import get_leaders

SEASON = "2025-26"


@pytest.fixture()
def rate_warehouse(tmp_path, monkeypatch):
    db = tmp_path / "rate_boards.duckdb"
    con = duckdb.connect(str(db))
    try:
        con.execute(
            "CREATE TABLE silver_leaders_stl ("
            "PLAYER_ID INTEGER, PLAYER TEXT, TEAM TEXT, GP INTEGER, MIN DOUBLE, STL INTEGER, "
            "_season TEXT)"
        )
        con.execute(
            "INSERT INTO silver_leaders_stl VALUES "
            "(101, 'Steady Thief', 'ABC', 70, 2000.0, 140, ?)",
            [SEASON],
        )
        con.execute(
            "CREATE TABLE silver_leaders_pts ("
            "PLAYER_ID INTEGER, PLAYER TEXT, TEAM TEXT, GP INTEGER, MIN DOUBLE, PTS INTEGER, "
            "FG3M INTEGER, FG3A INTEGER, FG3_PCT DOUBLE, _season TEXT)"
        )
        con.execute(
            "INSERT INTO silver_leaders_pts VALUES "
            "(202, 'Volume Shooter', 'ABC', 70, 2000.0, 1800, 100, 240, 0.417, ?)",
            [SEASON],
        )
    finally:
        con.close()
    monkeypatch.setattr(_store, "DB_PATH", db)
    monkeypatch.setattr(_store, "LOCK_PATH", tmp_path / ".write.lock")
    return db


def test_description_names_per_game_rate_categories():
    d = get_leaders.description
    for cat in ("PPG", "RPG", "APG"):
        assert cat in d
    assert "TOTALS" in d


def test_rate_final_rows_keep_public_contract(rate_warehouse):
    result = get_leaders.invoke({"stat_category": "SPG", "season": SEASON})
    assert result["ok"] is True
    assert result["rows"]
    assert all(set(row) == {
        "RANK", "PLAYER_ID", "PLAYER", "TEAM", "SPG", "GP", "MIN", "PLAYER_NAME",
    } for row in result["rows"])
    assert result["rows"][0]["PLAYER_ID"] == 101
    assert result["meta"]["season"] == SEASON


def test_fg3_final_rows_keep_public_contract(rate_warehouse):
    result = get_leaders.invoke({"stat_category": "FG3_PCT", "season": SEASON})
    assert result["ok"] is True
    assert result["rows"]
    assert all(set(row) == {
        "RANK", "PLAYER_ID", "PLAYER", "TEAM", "FG3_PCT", "FG3M", "FG3A",
        "FG3M_PER_GAME", "FG3A_PER_GAME", "GP", "MPG", "PLAYER_NAME",
    } for row in result["rows"])
    assert result["rows"][0]["PLAYER_ID"] == 202
    assert result["meta"]["season"] == SEASON
