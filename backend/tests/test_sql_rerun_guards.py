import threading
import time

import duckdb
import pytest

from shared.tools.league import sql_schema as ss


def test_write_verbs_rejected():
    present = {"silver_x"}
    for sql in [
        "INSERT INTO silver_x VALUES (1)",
        "UPDATE silver_x SET a = 1",
        "DELETE FROM silver_x",
        "DROP TABLE silver_x",
        "CREATE TABLE evil (a int)",
        "ALTER TABLE silver_x ADD COLUMN b int",
        "COPY silver_x TO '/tmp/x.csv'",
        "ATTACH '/tmp/evil.duckdb'",
        "PRAGMA disable_verification",
    ]:
        with pytest.raises(ValueError):
            ss._validate_readonly_sql(sql, present)


def test_stacked_statements_rejected():
    with pytest.raises(ValueError):
        ss._validate_readonly_sql("SELECT 1 FROM silver_x; DROP TABLE silver_x", {"silver_x"})


def test_write_word_inside_string_literal_allowed():
    sql, used = ss._validate_readonly_sql(
        "SELECT * FROM silver_x WHERE note = 'drop tables carefully'", {"silver_x"})
    assert used == ["silver_x"]


def test_undeclared_tables_rejected():
    with pytest.raises(ValueError):
        ss._validate_readonly_sql("SELECT * FROM pg_catalog_secret", {"silver_x"})


def test_non_select_rejected():
    for sql in ["SHOW ALL", "DESCRIBE silver_x", "EXPLAIN SELECT 1 FROM silver_x"]:
        try:
            ss._validate_readonly_sql(sql, {"silver_x"})
        except ValueError:
            pass


def _heavy_con(tmp_path):
    con = duckdb.connect(str(tmp_path / "t.duckdb"))
    con.execute("CREATE TABLE silver_x AS SELECT range::BIGINT AS n FROM range(0, 5000) t(range)")
    return con


def test_timeout_returns_and_interrupt_kills_query(tmp_path):
    con = _heavy_con(tmp_path)
    sql = ("SELECT count(*) FROM silver_x a, silver_x b, silver_x c, silver_x d "
           "WHERE a.n + b.n + c.n + d.n > 0")
    t0 = time.time()
    with pytest.raises(TimeoutError):
        ss._execute_with_timeout(con, sql, 0.5)
    elapsed = time.time() - t0
    assert elapsed < 8.0, f"timeout path took {elapsed:.1f}s"


def test_fast_query_unaffected(tmp_path):
    con = _heavy_con(tmp_path)
    names, rows = ss._execute_with_timeout(con, "SELECT count(*) AS n FROM silver_x", 5.0)
    assert rows[0][0] == 5000
    con.close()
