import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb
import pytest

from backfill_gamelogs_2024_25 import backfill
from normalize_gamelog_game_ids import normalize

COLS = ("SEASON_ID VARCHAR, Player_ID BIGINT, Game_ID VARCHAR, GAME_DATE VARCHAR, "
        "MATCHUP VARCHAR, WL VARCHAR, MIN INTEGER, FGM INTEGER, FGA INTEGER, FG_PCT DOUBLE, "
        "FG3M INTEGER, FG3A INTEGER, FG3_PCT DOUBLE, FTM INTEGER, FTA INTEGER, FT_PCT DOUBLE, "
        "OREB INTEGER, DREB INTEGER, REB INTEGER, AST INTEGER, STL INTEGER, BLK INTEGER, "
        "TOV INTEGER, PF INTEGER, PTS INTEGER, PLUS_MINUS INTEGER, VIDEO_AVAILABLE INTEGER, "
        "_source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR")

def glog(pid, gid, date, season="2024-25", pts=10):
    return ("22024", pid, gid, date, "X vs. Y", "W", 20, 4, 8, 0.5, 1, 2, 0.5,
            1, 1, 1.0, 1, 5, 6, 3, 1, 0, 2, 3, pts, 5, 0,
            "basketball-reference", season, "t", f"player:{pid}")


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(f"CREATE TABLE silver_player_gamelogs({COLS})")
    con.execute(f"CREATE TABLE silver_bbref_gamelogs_2024_25({COLS})")
    con.execute(
        "CREATE TABLE silver_team_games AS SELECT * FROM (VALUES "
        "(1, '0022400064', 'OCT 23, 2024', 'ATL vs. BKN')) "
        "AS t(Team_ID, Game_ID, GAME_DATE, MATCHUP)")
    con.executemany(
        "INSERT INTO silver_bbref_gamelogs_2024_25 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [glog(101, "202410230ATL", "Oct 23, 2024"),
         glog(102, "202410230ATL", "Oct 23, 2024")])
    con.close()
    return path


def test_backfill_inserts_missing_rows(db):
    out = backfill(str(db))
    assert out["inserted"] == 2
    con = duckdb.connect(str(db), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_player_gamelogs WHERE _season='2024-25'").fetchone()[0]
    con.close()
    assert n == 2


def test_backfill_idempotent(db):
    backfill(str(db))
    out = backfill(str(db))
    assert out["inserted"] == 0
    assert out["skipped"] == 2


def test_backfill_skips_already_present_player_dates(db):
    con = duckdb.connect(str(db))
    con.execute(
        "INSERT INTO silver_player_gamelogs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        glog(101, "0022400064", "Oct 23, 2024"))
    con.close()
    out = backfill(str(db))
    assert out["inserted"] == 1
    assert out["skipped"] == 1


def test_backfilled_rows_canonicalize_via_team_games_lookup(db):
    backfill(str(db))
    out = normalize(str(db))
    assert out["matched"] == 2
    assert out["unmatched"] == 0
    con = duckdb.connect(str(db), read_only=True)
    gids = {r[0] for r in con.execute('SELECT DISTINCT "Game_ID" FROM silver_player_gamelogs').fetchall()}
    con.close()
    assert gids == {"0022400064"}


def test_backfill_noop_without_source_table(tmp_path):
    path = tmp_path / "empty.duckdb"
    con = duckdb.connect(str(path))
    con.execute(f"CREATE TABLE silver_player_gamelogs({COLS})")
    con.close()
    out = backfill(str(path))
    assert out == {"inserted": 0, "skipped": 0, "source_rows": 0}
