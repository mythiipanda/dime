import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dedupe_gamelogs_sources import dedupe
from refresh_warehouse import check_grain_rollover_invariants

DDL = """CREATE TABLE silver_player_gamelogs(
    SEASON_ID VARCHAR, Player_ID BIGINT, Game_ID VARCHAR, GAME_DATE VARCHAR,
    MATCHUP VARCHAR, PTS INTEGER, _source VARCHAR, _season VARCHAR)"""


def row(pid, date, pts, source, season="2025-26", gid=None):
    gid = gid or f"{'bb' if source == 'basketball-reference' else 'sd'}{pid}{date}"
    return ("22025", pid, gid, date, "X vs. Y", pts, source, season)


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(DDL)
    con.executemany(
        "INSERT INTO silver_player_gamelogs VALUES (?,?,?,?,?,?,?,?)",
        [
            row(1, "Nov 5, 2025", 20, "basketball-reference"),
            row(1, "Nov 5, 2025", 20, "sportsdataverse:x"),
            row(1, "Nov 7, 2025", 30, "basketball-reference"),
            row(2, "Nov 5, 2025", 11, "sportsdataverse:x"),
            row(3, "Nov 5, 2025", 7, "basketball-reference", season="2024-25"),
        ],
    )
    con.close()
    return path


def test_dedupe_removes_only_twins(db):
    n = dedupe(str(db))
    assert n == 1
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute(
        "SELECT _source, COUNT(*) FROM silver_player_gamelogs GROUP BY 1 ORDER BY 1"
    ).fetchall()
    con.close()
    assert rows == [("basketball-reference", 3), ("sportsdataverse:x", 1)]


def test_dedupe_idempotent(db):
    assert dedupe(str(db)) == 1
    assert dedupe(str(db)) == 0


def test_dedupe_no_table(tmp_path):
    path = tmp_path / "empty.duckdb"
    duckdb.connect(str(path)).close()
    assert dedupe(str(path)) == 0


def test_invariant_flags_dupes_and_clears_post_dedupe(db):
    con = duckdb.connect(str(db), read_only=True)
    probs = check_grain_rollover_invariants(con, "2025-26")
    con.close()
    assert any("silver_player_gamelogs" in p and "duplicate" in p for p in probs)
    dedupe(str(db))
    con = duckdb.connect(str(db), read_only=True)
    probs = check_grain_rollover_invariants(con, "2025-26")
    con.close()
    assert not any("silver_player_gamelogs" in p for p in probs)


def test_unique_rows_preserved_across_seasons(db):
    dedupe(str(db))
    con = duckdb.connect(str(db), read_only=True)
    pts_sum = con.execute(
        "SELECT SUM(PTS) FROM silver_player_gamelogs WHERE _season = '2025-26'"
    ).fetchone()[0]
    assert pts_sum == 61
    con.close()
