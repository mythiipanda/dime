import asyncio
from datetime import date

import duckdb

from shared import store
from shared.tools import cap_rules
from shared.tools.cap_rules import materialize_league_evaluation_date
from shared.tools.league.sql_schema import (
    rerun_sql,
    sql_cacheability,
    sql_volatile_functions,
)


def test_sql_volatile_functions_detect_execution_time_and_randomness():
    volatile = sql_volatile_functions(
        "select now(), CURRENT_DATE, random(), current_timestamp, uuid(), localtimestamp, version()"
    )
    assert "now" in volatile
    assert "current_date" in volatile
    assert "random" in volatile
    assert "current_timestamp" in volatile
    assert "uuid" in volatile
    assert "localtimestamp" in volatile
    assert "version" in volatile
    assert sql_volatile_functions("select uuidv4(), current_query()") == [
        "current_query",
        "uuidv4",
    ]


def test_sql_volatile_functions_ignore_literals_and_comments():
    assert sql_volatile_functions(
        "select 'now()' as label -- random()\nwhere name = 'current_date'"
    ) == []


def test_sql_cacheability_never_marks_volatile_sql_cacheable():
    volatile = sql_cacheability("select random() as draw")
    assert volatile["cacheable"] is False
    assert volatile["volatile_functions"] == ["random"]
    assert "volatile_execution_context" in volatile["invalidation_inputs"]
    stable = sql_cacheability("select player_name from silver_hist_player_seasons")
    assert stable["cacheable"] is True
    assert stable["volatile_functions"] == []
    assert stable["invalidation_inputs"] == [
        "warehouse_sha256",
        "implementation_revision",
    ]


def test_evaluation_date_materialization_is_explicit_and_cacheable(monkeypatch):
    monkeypatch.setattr(cap_rules, "league_today", lambda: date(2026, 1, 2))
    implicit = materialize_league_evaluation_date("")
    assert implicit["materialized_args"] == {"evaluation_date": "2026-01-02"}
    assert implicit["implicit"] is True
    assert implicit["cacheable"] is True
    assert implicit["timezone"] == "America/New_York"
    assert "league_date" in implicit["invalidation_inputs"]
    explicit = materialize_league_evaluation_date("2024-04-14")
    assert explicit["materialized_args"] == {"evaluation_date": "2024-04-14"}
    assert explicit["implicit"] is False


def test_evaluation_date_materialization_marks_invalid_input_uncacheable():
    invalid = materialize_league_evaluation_date("04/14/2024")
    assert invalid["cacheable"] is False
    assert invalid["materialized_args"] == {"evaluation_date": None}
    assert invalid["validation_error"] == "evaluation_date must be YYYY-MM-DD"


def test_rerun_sql_carries_volatile_cacheability_metadata(tmp_path, monkeypatch):
    warehouse = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(warehouse))
    try:
        con.execute("create table silver_rosters (player_name varchar)")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", warehouse)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_identity_cache_clear()
    try:
        volatile = asyncio.run(rerun_sql("select now() as at"))
        stable = asyncio.run(rerun_sql("select 1 as n"))
    finally:
        store.warehouse_tables_cache_clear()
        store.warehouse_identity_cache_clear()
        store.warehouse_pool_clear()
    assert volatile["ok"] is True
    assert volatile["cacheability"]["cacheable"] is False
    assert volatile["cacheability"]["volatile_functions"] == ["now"]
    assert stable["ok"] is True
    assert stable["cacheability"]["cacheable"] is True
