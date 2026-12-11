import duckdb
import polars as pl
import pytest

from shared import store
from shared.sources.base import FetchMeta, FetchResult
from shared.tools.league import get_combine
import shared.tools.league as league_pkg


@pytest.fixture()
def temp_warehouse(monkeypatch, tmp_path):
    path = tmp_path / "warehouse.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield path
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _seed_combine(path, season, count):
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, "
            "HEIGHT_WO_SHOES DOUBLE, WINGSPAN DOUBLE, _season VARCHAR)")
        con.executemany(
            "INSERT INTO silver_combine VALUES (?, ?, ?, ?)",
            [(f"Prospect {i:02d}", 72.0 + i * 0.1, 74.0 + i * 0.1, season)
             for i in range(count)])
    finally:
        con.close()


def _assert_truthful_cap(result, count):
    assert result["ok"], result.get("error")
    assert len(result["rows"]) == 25
    assert result["row_count"] == 25
    meta = result["meta"]
    assert meta["total_rows"] == count
    assert meta["capped"] is True
    assert f"showing 25 of {count} rows" in meta["truncation_note"]
    assert "silver_combine" in meta["truncation_note"]


def test_get_combine_reports_complete_seeded_cohort_cap(monkeypatch, temp_warehouse):
    count = 30
    _seed_combine(temp_warehouse, "2025", count)

    def explode(season):
        raise AssertionError(f"live combine fetch must not run for seeded {season}")

    monkeypatch.setattr(league_pkg.nba_stats, "combine", explode)
    result = get_combine.invoke({"season": "2025"})
    _assert_truthful_cap(result, count)


def test_get_combine_fallback_year_reports_complete_seeded_cohort_cap(monkeypatch, temp_warehouse):
    count = 32
    _seed_combine(temp_warehouse, "2025", count)

    def empty_except_fallback(season):
        if str(season) == "2025":
            raise AssertionError("live combine fetch must not run for the seeded fallback year")
        return FetchResult(
            frame=pl.DataFrame(),
            meta=FetchMeta("nba_stats", str(season)),
            ok=False,
            error="empty upstream response")

    monkeypatch.setattr(league_pkg.nba_stats, "combine", empty_except_fallback)
    result = get_combine.invoke({"season": "2026"})
    _assert_truthful_cap(result, count)
    assert result["meta"]["note"] == (
        "requested draft year 2026 is not seeded; showing 2025, "
        "the newest available combine year")
