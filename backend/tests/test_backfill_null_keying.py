import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from backfill_player_keys import backfill


def _make(db, with_key_column):
    con = duckdb.connect(str(db))
    if with_key_column:
        con.execute("CREATE TABLE silver_test (PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR)")
        con.execute("INSERT INTO silver_test VALUES ('Jayson Tatum', 'jasontatum'), ('Jaylen Wells', NULL)")
    else:
        con.execute("CREATE TABLE silver_test (PLAYER_NAME VARCHAR)")
        con.execute("INSERT INTO silver_test VALUES ('Jayson Tatum'), ('Jaylen Wells')")
    con.close()


def test_backfill_keys_null_rows_in_prekeyed_table(tmp_path):
    db = tmp_path / "wh.duckdb"
    _make(db, with_key_column=True)
    report = backfill(str(db))
    assert report.get("silver_test") == 1
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT PLAYER_NAME, PLAYER_KEY FROM silver_test ORDER BY 1").fetchall()
    con.close()
    assert rows[0][1] is not None and rows[1][1] is not None
    assert rows[1][1] == "jasontatum" or rows[0][1] == "jasontatum"


def test_backfill_skips_fully_keyed_table(tmp_path):
    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_test (PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR)")
    con.execute("INSERT INTO silver_test VALUES ('Jayson Tatum', 'jasontatum')")
    con.close()
    report = backfill(str(db))
    assert "silver_test" not in report


def test_backfill_adds_column_when_absent(tmp_path):
    db = tmp_path / "wh.duckdb"
    _make(db, with_key_column=False)
    report = backfill(str(db))
    assert report.get("silver_test") == 2
    con = duckdb.connect(str(db), read_only=True)
    nulls = con.execute("SELECT COUNT(*) FROM silver_test WHERE PLAYER_KEY IS NULL").fetchone()[0]
    con.close()
    assert nulls == 0
