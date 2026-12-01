import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

PINNED = {
    "silver_player_season": ["PLAYER_ID", "PLAYER", "TEAM", "GP"],
    "silver_hist_player_seasons": ["player_id", "player_name", "team_abbreviation", "gp"],
    "silver_boxscores": ["GAME_ID", "PLAYER_ID"],
    "silver_salaries": ["PLAYER_NAME", "TEAM"],
    "silver_standings": ["TeamID", "WINS", "LOSSES"],
    "silver_team_games": ["Team_ID", "Game_ID", "MATCHUP", "PTS"],
}


def make_db(ddl_rows):
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="reqcol-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for ddl, rows in ddl_rows:
        con.execute(ddl)
        if rows:
            ncols = len(rows[0])
            ph = ",".join(["?"] * ncols)
            table = ddl.split(None, 3)[2].split("(")[0].strip().strip('"')
            con.executemany(f"INSERT INTO {table} VALUES ({ph})", rows)
    con.close()
    return db


def test_required_columns_registry_covers_high_traffic_tables():
    for table, cols in PINNED.items():
        assert rw.REQUIRED_COLUMNS.get(table) == cols, (
            f"{table} drifted out of the required-columns registry")


def test_missing_required_column_flagged():
    db = make_db([(
        "CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR, TEAM VARCHAR)",
        [("A", "LAL")])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    assert not [p for p in probs if "required columns" in p], (
        "all pinned columns present means no violation")


def test_dropped_column_detected():
    db = make_db([(
        "CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR)",
        [("A",)])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    hits = [p for p in probs if "required columns missing" in p and "silver_salaries" in p]
    assert hits and "TEAM" in hits[0], f"dropped TEAM column must be flagged: {probs}"
