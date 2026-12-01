import sys
import tempfile
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.backfill_player_keys import backfill, candidate_tables


@pytest.fixture
def db():
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, SALARY DOUBLE)")
    con.execute("INSERT INTO silver_salaries VALUES ('Paul McNeil, Jr.', 100.0), ('Bogdan Bogdanović', 200.0)")
    con.execute("CREATE TABLE silver_player_season (PLAYER VARCHAR, GP DOUBLE)")
    con.execute("INSERT INTO silver_player_season VALUES ('Bobby Portis Jr.', 70.0)")
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, PTS DOUBLE)")
    con.execute("INSERT INTO silver_team_games VALUES ('BOS', 100.0)")
    con.execute("CREATE TABLE already_keyed (PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR)")
    con.execute("INSERT INTO already_keyed VALUES ('X Y', 'xy')")
    con.close()
    return path


def names(db, table):
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute(f'SELECT * FROM "{table}"').fetchall()
    cols = [d[0] for d in con.description]
    con.close()
    return cols, rows


def test_keys_name_tables_and_skips_others(db):
    report = backfill(str(db))
    assert set(report) == {"silver_salaries", "silver_player_season"}
    cols, rows = names(db, "silver_salaries")
    assert "PLAYER_KEY" in cols
    keys = {r[cols.index("PLAYER_KEY")] for r in rows}
    assert keys == {"paulmcneil", "bogdanbogdanovic"}
    cols, rows = names(db, "silver_player_season")
    assert rows[0][cols.index("PLAYER_KEY")] == "bobbyportis"


def test_team_games_untouched_and_keyed_table_skipped(db):
    backfill(str(db))
    cols, _ = names(db, "silver_team_games")
    assert "PLAYER_KEY" not in cols
    cols, rows = names(db, "already_keyed")
    assert rows[0][cols.index("PLAYER_KEY")] == "xy"
    report = backfill(str(db))
    assert report == {}


def test_dry_run_reports_without_mutating(db):
    report = backfill(str(db), dry_run=True)
    assert set(report) == {"silver_salaries", "silver_player_season"}
    cols, _ = names(db, "silver_salaries")
    assert "PLAYER_KEY" not in cols


def test_idempotent_double_run(db):
    first = backfill(str(db))
    second = backfill(str(db))
    assert first and second == {}
