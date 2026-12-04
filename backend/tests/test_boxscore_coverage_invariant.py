import sys
import tempfile
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse as rw


def build(box_games, shot_games, season="2025-26"):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, _season VARCHAR)")
    con.execute("CREATE TABLE silver_hist_shots (game_id VARCHAR, _season VARCHAR)")
    for i in range(box_games):
        con.execute("INSERT INTO silver_boxscores VALUES (?, ?)", [f"b{i}", season])
    for i in range(shot_games):
        con.execute("INSERT INTO silver_hist_shots VALUES (?, ?)", [f"s{i}", season])
    con.close()
    return path


def flagged(path):
    con = duckdb.connect(str(path), read_only=True)
    try:
        return rw.check_boxscore_coverage_invariants(con)
    finally:
        con.close()


def test_large_gap_flagged():
    path = build(750, 1322)
    probs = flagged(path)
    assert len(probs) == 1
    assert "750/1322" in probs[0] and "backfill" in probs[0]


def test_small_gap_passes():
    path = build(1300, 1322)
    assert flagged(path) == []


def test_full_coverage_passes():
    path = build(1322, 1322)
    assert flagged(path) == []


def test_missing_tables_graceful():
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE t (x INT)")
    con.close()
    assert flagged(path) == []
