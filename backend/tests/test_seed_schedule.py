import sys
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts import seed_schedule as ss
from shared import store


@pytest.fixture()
def scratch(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "wh.duckdb")
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield tmp_path
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


class FakeResult:
    ok = True
    error = None

    def __init__(self, rows: int):
        self.frame = pl.DataFrame({
            "id": [str(400000000 + i) for i in range(rows)],
            "date": [f"2026-12-{i + 1:02d}T00:00Z" for i in range(rows)],
            "name": ["A at B"] * rows,
            "season_year": [2027] * rows,
            "season_display_name": ["2026-27"] * rows,
        })


def fake_fetch(rows: int):
    def fetch(team_id, year, season):
        assert year == 2027
        return FakeResult(rows)
    return fetch


def test_seed_team_season_writes_rows(scratch):
    team = {"id": 1610612737, "abbreviation": "ATL"}
    assert ss.seed_team_season(team, "2026-27", True, fetch_fn=fake_fetch(5))
    con = store.connect(read_only=True)
    try:
        row = con.execute(
            "SELECT COUNT(*), COUNT(DISTINCT team_abbreviation) "
            "FROM silver_schedule WHERE _season = '2026-27'").fetchone()
        assert row == (5, 1)
        abbr = con.execute(
            "SELECT DISTINCT team_abbreviation FROM silver_schedule").fetchone()
        assert abbr[0] == "ATL"
    finally:
        con.close()


def test_refetch_replaces_rows_not_appends(scratch):
    team = {"id": 1610612737, "abbreviation": "ATL"}
    assert ss.seed_team_season(team, "2026-27", True, fetch_fn=fake_fetch(5))
    assert ss.seed_team_season(team, "2026-27", True, fetch_fn=fake_fetch(3))
    con = store.connect(read_only=True)
    try:
        n = con.execute(
            "SELECT COUNT(*) FROM silver_schedule "
            "WHERE _season = '2026-27'").fetchone()[0]
        assert n == 3
    finally:
        con.close()


def test_two_teams_coexist(scratch):
    atl = {"id": 1610612737, "abbreviation": "ATL"}
    mia = {"id": 1610612748, "abbreviation": "MIA"}
    assert ss.seed_team_season(atl, "2026-27", True, fetch_fn=fake_fetch(4))
    assert ss.seed_team_season(mia, "2026-27", True, fetch_fn=fake_fetch(4))
    con = store.connect(read_only=True)
    try:
        n = con.execute(
            "SELECT COUNT(*) FROM silver_schedule").fetchone()[0]
        assert n == 8
    finally:
        con.close()


def test_empty_upstream_is_failure(scratch):
    team = {"id": 1610612737, "abbreviation": "ATL"}
    assert not ss.seed_team_season(team, "2026-27", True, fetch_fn=fake_fetch(0))


def test_end_year():
    assert ss.end_year("2026-27") == 2027
    assert ss.end_year("2025-26") == 2026
