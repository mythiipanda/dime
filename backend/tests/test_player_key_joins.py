import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.player_key_joins import (JOIN_COVERAGE_CEILINGS, MAX_NULL_KEY_RATE,
                                     check_join_coverage)

DDL_SAL = "CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR, sal INTEGER)"
DDL_SEA = "CREATE TABLE silver_player_season(PLAYER VARCHAR, PLAYER_KEY VARCHAR, gp INTEGER)"


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(DDL_SAL)
    con.execute(DDL_SEA)
    con.executemany("INSERT INTO silver_salaries VALUES (?,?,?)", [
        ("Jayson Tatum", "jaysontatum", 100),
        ("Jaylen Brown", "jaylenbrown", 90),
        ("Ghost Player", "ghostplayer", 10),
    ])
    con.executemany("INSERT INTO silver_player_season VALUES (?,?,?)", [
        ("Jayson Tatum", "jaysontatum", 70),
        ("Jaylen Brown", "jaylenbrown", 60),
    ])
    con.close()
    return str(path)


def test_legit_orphans_within_ceiling_pass(db):
    con = duckdb.connect(db, read_only=True)
    assert check_join_coverage(con) == []
    con.close()


def test_orphan_rate_regression_flags(db):
    con = duckdb.connect(db)
    con.execute("INSERT INTO silver_salaries VALUES ('X1','x1',1),('X2','x2',1),('X3','x3',1)")
    con.close()
    con = duckdb.connect(db, read_only=True)
    probs = check_join_coverage(con)
    con.close()
    assert any("silver_salaries" in p and "orphan" in p for p in probs)


def test_null_key_with_name_flags(tmp_path):
    path = tmp_path / "w2.duckdb"
    con = duckdb.connect(str(path))
    con.execute(DDL_SAL)
    con.execute("INSERT INTO silver_salaries VALUES ('A',NULL,1),('B',NULL,1),('C','c',1)")
    con.close()
    con = duckdb.connect(str(path), read_only=True)
    probs = check_join_coverage(con)
    con.close()
    assert any("NULL" in p and "silver_salaries" in p for p in probs)


def test_nonplayer_rows_not_counted(tmp_path):
    path = tmp_path / "w3.duckdb"
    con = duckdb.connect(str(path))
    con.execute(DDL_SAL)
    con.execute("INSERT INTO silver_salaries VALUES (NULL,NULL,1),(NULL,NULL,1)")
    con.close()
    con = duckdb.connect(str(path), read_only=True)
    probs = check_join_coverage(con)
    con.close()
    assert not any("NULL PLAYER_KEY" in p for p in probs)


def test_unkeyed_tables_silent(tmp_path):
    path = tmp_path / "w4.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR, sal INTEGER)")
    con.execute("INSERT INTO silver_salaries VALUES ('A', 1)")
    con.close()
    con = duckdb.connect(str(path), read_only=True)
    assert check_join_coverage(con) == []
    con.close()


def test_ceilings_have_rationale():
    for spec in JOIN_COVERAGE_CEILINGS:
        assert spec["rationale"] and spec["max_orphan_rate"] > 0
    assert 0 < MAX_NULL_KEY_RATE < 0.5
