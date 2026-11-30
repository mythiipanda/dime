import sys
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts import seed_prospects as sp
from shared import store
from shared.sources.base import FetchMeta, FetchResult


@pytest.fixture()
def scratch(tmp_path):
    db = tmp_path / "wh.duckdb"
    old_db, old_lock = store.DB_PATH, store.LOCK_PATH
    store.DB_PATH = db
    store.LOCK_PATH = tmp_path / ".write.lock"
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield db
    store.DB_PATH, store.LOCK_PATH = old_db, old_lock
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _stats(name: str) -> pl.DataFrame:
    return pl.DataFrame({
        "PLAYER_NAME": [name], "TEAM": ["Duke"], "GP": [10.0],
        "PTS": [19.0], "REB": [6.0], "AST": [4.0], "TS_PCT": [0.6],
        "USG": [25.0]})


def _fake_cbb(calls: list[int]):
    def fake(year: int) -> FetchResult:
        calls.append(year)
        return FetchResult(
            frame=_stats(f"Player {year}"),
            meta=FetchMeta(source="barttorvik", season=str(year)))
    return fake


def test_prospect_years_spans_first_to_current() -> None:
    assert sp.prospect_years(2010, 2008) == [2008, 2009, 2010]
    assert sp.prospect_years(2008, 2008) == [2008]
    assert sp.prospect_years(2007, 2008) == []


def test_backfill_loads_every_missing_year(scratch, monkeypatch) -> None:
    calls: list[int] = []
    monkeypatch.setattr(sp._cbb, "get_player_stats", _fake_cbb(calls))
    monkeypatch.setattr(sp.time, "sleep", lambda _s: None)
    n = sp.load_prospect_stats_multi([2025, 2026, 2027], 2027, dry_run=False)
    assert calls == [2025, 2026, 2027]
    assert n == 3
    assert sp.loaded_stats_seasons() == {"2025", "2026", "2027"}


def test_loaded_historical_years_skip_but_current_refreshes(
        scratch, monkeypatch) -> None:
    calls: list[int] = []
    monkeypatch.setattr(sp._cbb, "get_player_stats", _fake_cbb(calls))
    monkeypatch.setattr(sp.time, "sleep", lambda _s: None)
    sp.load_prospect_stats_multi([2025, 2026, 2027], 2027, dry_run=False)
    calls.clear()
    sp.load_prospect_stats_multi([2025, 2026, 2027], 2027, dry_run=False)
    assert calls == [2027]


def test_failed_year_is_not_marked_loaded(scratch, monkeypatch) -> None:
    def flaky(year: int) -> FetchResult:
        if year == 2026:
            return FetchResult(frame=pl.DataFrame(),
                               meta=FetchMeta(source="barttorvik",
                                              season=str(year)),
                               error="boom")
        return FetchResult(frame=_stats("x"),
                           meta=FetchMeta(source="barttorvik",
                                          season=str(year)))
    monkeypatch.setattr(sp._cbb, "get_player_stats", flaky)
    monkeypatch.setattr(sp.time, "sleep", lambda _s: None)
    sp.load_prospect_stats_multi([2026, 2027], 2027, dry_run=False)
    assert sp.loaded_stats_seasons() == {"2027"}


def test_replace_season_does_not_duplicate_rows(scratch, monkeypatch) -> None:
    calls: list[int] = []
    monkeypatch.setattr(sp._cbb, "get_player_stats", _fake_cbb(calls))
    monkeypatch.setattr(sp.time, "sleep", lambda _s: None)
    sp.load_prospect_stats_multi([2027], 2027, dry_run=False)
    sp.load_prospect_stats_multi([2027], 2027, dry_run=False)
    con = store.connect(read_only=True)
    n = con.execute(
        "SELECT COUNT(*) FROM silver_prospect_stats WHERE _season = '2027'"
    ).fetchone()[0]
    con.close()
    assert n == 1
