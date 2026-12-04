import sys
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.tools import team as team_mod


@pytest.fixture()
def boxscore_warehouse(tmp_path, monkeypatch):
    path = tmp_path / "warehouse.duckdb"
    game_id = "0022500001"
    fetched_at = datetime.now(timezone.utc).isoformat()
    con = duckdb.connect(str(path))
    try:
        con.execute("""
        CREATE TABLE silver_boxscores (
            GAME_ID VARCHAR,
            PLAYER_ID BIGINT,
            PLAYER_NAME VARCHAR,
            TEAM_ABBREVIATION VARCHAR,
            PTS INTEGER,
            _source VARCHAR,
            _season VARCHAR,
            _fetched_at VARCHAR,
            _entity VARCHAR
        )
        """)
        rows = [
            (
                game_id,
                1000 + index,
                "Deep Bench Marker" if index == 26 else f"Player {index}",
                "BOS" if index % 2 == 0 else "NYK",
                index,
                "nba_api",
                "2025-26",
                fetched_at,
                f"game:{game_id}",
            )
            for index in range(30)
        ]
        con.executemany(
            "INSERT INTO silver_boxscores VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            rows)
    finally:
        con.close()

    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_identity_cache_clear()
    store.warehouse_pool_clear()
    yield game_id
    store.warehouse_tables_cache_clear()
    store.warehouse_identity_cache_clear()
    store.warehouse_pool_clear()


def test_boxscore_returns_complete_game_entity_slice(boxscore_warehouse, monkeypatch):
    def forbidden_live_fetch(*args, **kwargs):
        raise AssertionError("live fetch must not be used for a warehouse hit")

    monkeypatch.setattr(
        team_mod.nba_stats, "boxscore_traditional", forbidden_live_fetch)

    out = team_mod.get_boxscore.invoke(
        {"game_id": boxscore_warehouse, "season": "2025-26"})

    assert out["ok"] is True
    assert len(out["rows"]) == 30
    names = {row["PLAYER_NAME"] for row in out["rows"]}
    assert "Deep Bench Marker" in names
    assert out["meta"]["rows"] == 30
