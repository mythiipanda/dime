import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import coverage, store
from shared.tools.league.leaders import get_team_compare

SEASON = "2025-26"


@pytest.fixture()
def team_compare_warehouse(tmp_path, monkeypatch):
    path = tmp_path / "team_compare.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_boxscores ("
            "TEAM_ID INTEGER, teamTricode VARCHAR, points INTEGER, "
            "GAME_ID VARCHAR, comment VARCHAR, _season VARCHAR)"
        )
        con.executemany(
            "INSERT INTO silver_boxscores VALUES (?, ?, ?, ?, ?, ?)",
            [
                (1610612738, "BOS", 110, "0022500001", None, SEASON),
                (1610612738, "BOS", 120, "0022500002", None, SEASON),
                (1610612743, "DEN", 100, "0022500003", None, SEASON),
            ],
        )
        con.execute(
            "CREATE TABLE silver_standings ("
            "TeamCity VARCHAR, TeamName VARCHAR, WINS INTEGER, "
            "LOSSES INTEGER, _season VARCHAR)"
        )
        con.executemany(
            "INSERT INTO silver_standings VALUES (?, ?, ?, ?, ?)",
            [
                ("Boston", "Celtics", 50, 20, SEASON),
                ("Denver", "Nuggets", 45, 25, SEASON),
            ],
        )
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store._tables_cache.clear()
    store._pool_evict_all()
    store.warehouse_identity_cache_clear()
    coverage.coverage_cache_clear()
    yield
    coverage.coverage_cache_clear()


def test_team_compare_rows_keep_public_contract(team_compare_warehouse):
    result = get_team_compare.invoke({"stat_category": "PTS", "season": SEASON})
    assert result["ok"] is True
    assert len(result["rows"]) == 2
    assert all(set(row) == {
        "RANK", "TEAM_ID", "TEAM", "ABBREV", "PTS", "GP", "PER_GAME",
        "W", "L", "RECORD",
    } for row in result["rows"])
    assert result["rows"][0]["TEAM"] == "Boston Celtics"
    assert result["rows"][0]["RECORD"] == "50-20"
    assert result["meta"]["season"] == SEASON
