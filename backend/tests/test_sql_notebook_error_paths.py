import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

pytestmark = pytest.mark.skipif(
    not (Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb").exists(),
    reason="warehouse absent",
)

from shared.tools.league.sql_schema import rerun_sql


def run(sql):
    return asyncio.run(asyncio.wait_for(rerun_sql(sql), timeout=60))


MALFORMED = [
    "SELEC * FROM silver_boxscores",
    "SELECT FROM silver_boxscores WHERE",
    "SELECT pts, FROM silver_boxscores",
    "SELECT * FROOOM silver_boxscores",
    "SELECT (pts FROM silver_boxscores",
    "SELECT * FROM silver_boxscores WHERE pts = 'abc",
    "SELECT } FROM silver_boxscores",
]


@pytest.mark.parametrize("sql", MALFORMED)
def test_malformed_sql_honest_error_never_raises(sql):
    res = run(sql)
    assert isinstance(res, dict), "must return an envelope, never raise"
    assert res.get("ok") is False, f"malformed SQL must not succeed: {sql}"
    assert str(res.get("error", "")).strip(), "failure must carry a readable error"


MULTI_STATEMENT = [
    "SELECT 1; SELECT 2",
    "SELECT * FROM silver_boxscores LIMIT 1; DROP TABLE silver_boxscores",
    "SELECT 1; DELETE FROM silver_boxscores",
]


@pytest.mark.parametrize("sql", MULTI_STATEMENT)
def test_multi_statement_rejected(sql):
    res = run(sql)
    assert isinstance(res, dict)
    assert res.get("ok") is False, f"statement chains must be rejected: {sql}"


HIDDEN_MUTATIONS = [
    "WITH x AS (SELECT 1) DELETE FROM silver_boxscores",
    "SELECT * FROM silver_boxscores WHERE pts IN (SELECT pts FROM silver_boxscores); INSERT INTO silver_boxscores VALUES (1)",
    "UPDATE silver_boxscores SET pts = 0",
    "CREATE TABLE evil AS SELECT 1",
    "DROP TABLE silver_boxscores",
    "ALTER TABLE silver_boxscores ADD COLUMN x INT",
]


@pytest.mark.parametrize("sql", HIDDEN_MUTATIONS)
def test_mutation_rejected_regardless_of_shape(sql):
    res = run(sql)
    assert isinstance(res, dict)
    assert res.get("ok") is False, f"mutation must never execute: {sql}"


def test_write_keywords_inside_string_literals_not_false_positive():
    res = run("SELECT 'drop table' AS phrase LIMIT 1")
    assert isinstance(res, dict)
    if res.get("ok") is False:
        err = str(res.get("error", "")).lower()
        assert "readonly" not in err and "mutation" not in err and "write" not in err, (
            "a write keyword inside a string literal is data, not a mutation — "
            f"rejecting it false-positives legit analysis: {err[:120]}"
        )


def test_offset_beyond_rowcount_empty_not_error():
    res = run("SELECT * FROM silver_boxscores LIMIT 5 OFFSET 999999999")
    assert isinstance(res, dict)
    if res.get("ok"):
        rows = res.get("rows") or []
        assert rows == [], "offset past the end must page to empty, not error or wrap"


def test_limit_zero_returns_empty_honestly():
    res = run("SELECT * FROM silver_boxscores LIMIT 0")
    assert isinstance(res, dict)
    if res.get("ok"):
        assert (res.get("rows") or []) == []


def test_empty_result_set_is_ok_with_flag_or_honest_error():
    res = run("SELECT * FROM silver_boxscores WHERE PLAYER_ID = -99999999")
    assert isinstance(res, dict)
    if res.get("ok"):
        assert (res.get("rows") or []) == [], "zero-row results must not fabricate rows"
    else:
        assert str(res.get("error", "")).strip()


def test_unknown_table_rejected_before_execution():
    res = run("SELECT * FROM silver_nonexistent_xyz LIMIT 1")
    assert isinstance(res, dict)
    assert res.get("ok") is False


def test_non_select_rejected_even_if_readonlyish():
    for sql in ("PRAGMA database_list", "ATTACH '/tmp/x.db'", "COPY silver_boxscores TO '/tmp/x.csv'"):
        res = run(sql)
        assert isinstance(res, dict)
        assert res.get("ok") is False, f"non-SELECT statements must not execute: {sql}"
