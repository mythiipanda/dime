import sys
import time
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources import nba_stats  # noqa: E402
from shared.sources.base import FetchResult, FetchMeta  # noqa: E402


@pytest.fixture(autouse=True)
def reset_cache():
    nba_stats._reset_combine_cache_for_tests()
    yield
    nba_stats._reset_combine_cache_for_tests()


def _frame(n=3):
    return pl.DataFrame([
        {"PLAYER_ID": i, "PLAYER_NAME": f"P{i}", "HEIGHT_WO_SHOES_FT_IN": "6-6"}
        for i in range(n)
    ])


def test_repeat_call_within_ttl_hits_cache(monkeypatch):
    calls = []
    real_safe = nba_stats.safe

    def counting_safe(source, season, fn, *a, **k):
        calls.append(season)
        return FetchResult(frame=_frame(), meta=FetchMeta(source, season))

    monkeypatch.setattr(nba_stats, "safe", counting_safe)
    monkeypatch.setattr(nba_stats, "_COMBINE_TTL_S", 3600.0)
    first = nba_stats.combine("2025")
    second = nba_stats.combine("2025")
    assert first.ok and second.ok
    assert calls == ["2025"]


def test_cache_expiry_refetches(monkeypatch):
    calls = []

    def counting_safe(source, season, fn, *a, **k):
        calls.append(season)
        return FetchResult(frame=_frame(), meta=FetchMeta(source, season))

    monkeypatch.setattr(nba_stats, "safe", counting_safe)
    nba_stats.combine("2025")
    real = time.monotonic
    monkeypatch.setattr(time, "monotonic", lambda: real() + nba_stats._COMBINE_TTL_S + 5)
    nba_stats.combine("2025")
    assert calls == ["2025", "2025"]


def test_failures_are_not_cached(monkeypatch):
    calls = []

    def flaky_safe(source, season, fn, *a, **k):
        calls.append(season)
        if len(calls) == 1:
            return FetchResult(frame=pl.DataFrame(), meta=FetchMeta(source, season),
                               ok=False, error="boom")
        return FetchResult(frame=_frame(), meta=FetchMeta(source, season))

    monkeypatch.setattr(nba_stats, "safe", flaky_safe)
    first = nba_stats.combine("2025")
    assert not first.ok
    second = nba_stats.combine("2025")
    assert second.ok
    assert len(calls) == 2


def test_seasons_cached_independently(monkeypatch):
    calls = []

    def counting_safe(source, season, fn, *a, **k):
        calls.append(season)
        return FetchResult(frame=_frame(), meta=FetchMeta(source, season))

    monkeypatch.setattr(nba_stats, "safe", counting_safe)
    nba_stats.combine("2024")
    nba_stats.combine("2025")
    nba_stats.combine("2024")
    nba_stats.combine("2025")
    assert calls == ["2024", "2025"]


def test_get_combine_reads_warehouse_without_live_fetch(monkeypatch, tmp_path):
    import duckdb
    from shared import store
    path = tmp_path / "w.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, "
        "HEIGHT_WO_SHOES_FT_IN VARCHAR, WINGSPAN_FT_IN VARCHAR, _season VARCHAR)")
    con.execute("INSERT INTO silver_combine VALUES ('Warehouse Kid', '6-7', '7-0', '2025')")
    con.close()

    def explode(season):
        raise AssertionError(f"live combine fetch must not run for a seeded season ({season})")

    import shared.tools.league as league_pkg
    monkeypatch.setattr(league_pkg.nba_stats, "combine", explode)
    from shared.tools.league import get_combine
    res = get_combine.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    assert any(r.get("PLAYER_NAME") == "Warehouse Kid" for r in res["rows"])
