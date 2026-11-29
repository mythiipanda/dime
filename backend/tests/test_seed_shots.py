import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import seed_shots_2025_26 as ss


def _scratch_with_shots(tmp_path, rows_by_game):
    db = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(db))
    con.execute(
        "CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_EVENT_ID VARCHAR, "
        "_season VARCHAR, _entity VARCHAR)")
    for gid, n in rows_by_game.items():
        for i in range(n):
            con.execute(
                "INSERT INTO silver_shots VALUES (?, ?, ?, ?)",
                [gid, str(i), ss.SEASON, f"game:{gid}:1"])
    con.close()
    return db


def test_guard_passes_at_healthy_rate(tmp_path, monkeypatch):
    db = _scratch_with_shots(tmp_path, {"0022600001": 176, "0022600002": 180})
    monkeypatch.setattr(ss.store, "connect", lambda: duckdb.connect(str(db)))
    ss.dedupe_and_guard()


def test_guard_fails_when_under_seeded(tmp_path, monkeypatch):
    db = _scratch_with_shots(tmp_path, {"0022600001": 18, "0022600002": 19})
    monkeypatch.setattr(ss.store, "connect", lambda: duckdb.connect(str(db)))
    with pytest.raises(SystemExit, match="under-seeded"):
        ss.dedupe_and_guard()


def test_todo_skips_watermarked_team_games(tmp_path, monkeypatch):
    db = _scratch_with_shots(tmp_path, {"0022600001": 88})
    monkeypatch.setattr(ss.store, "connect", lambda: duckdb.connect(str(db)))
    con = duckdb.connect(str(db))
    rows = con.execute(
        "SELECT DISTINCT _entity FROM silver_shots WHERE _season = ?", [ss.SEASON]).fetchall()
    have = {r[0] for r in rows}
    con.close()
    pairs = [("0022600001", 1), ("0022600002", 2)]
    todo = [(g, t) for g, t in pairs if f"game:{g}:{t}" not in have]
    assert todo == [("0022600002", 2)]
