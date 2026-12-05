import sys
import time
from pathlib import Path
from types import SimpleNamespace

import duckdb
import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources import cbb  # noqa: E402
from shared.sources.base import FetchResult, FetchMeta  # noqa: E402

PROSPECT_COLS = ["PLAYER_NAME", "TEAM", "GP", "PTS", "REB", "AST", "TS_PCT", "USG"]


def _fake_payload(names=("Alpha One", "Beta Two")):
    rows = []
    for name in names:
        x = [None] * 64
        x[0] = name
        x[1] = "Test U"
        x[3] = 30.0
        x[6] = 25.0
        x[8] = 60.0
        x[14] = 5.0
        x[17] = 8.0
        x[20] = 4.0
        x[59] = 6.0
        x[60] = 4.0
        x[63] = 20.0
        rows.append(x)
    return rows


class FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


class FakeClient:
    def __init__(self, payload, counter):
        self._payload = payload
        self._counter = counter

    def get(self, url, params=None):
        self._counter.append(1)
        return FakeResponse(self._payload)


@pytest.fixture(autouse=True)
def reset_cbb():
    cbb._reset_cache_for_tests()
    yield
    cbb._reset_cache_for_tests()


def test_second_call_within_ttl_serves_cache(monkeypatch):
    counter = []
    fake = FakeClient(_fake_payload(), counter)
    monkeypatch.setattr(cbb, "_client", lambda: fake)
    first = cbb.get_player_stats(2025)
    second = cbb.get_player_stats(2025)
    assert first.ok and second.ok
    assert len(counter) == 1
    assert first.frame.height == second.frame.height == 2


def test_cache_expires_after_ttl(monkeypatch):
    counter = []
    fake = FakeClient(_fake_payload(), counter)
    monkeypatch.setattr(cbb, "_client", lambda: fake)
    cbb.get_player_stats(2025)
    assert len(counter) == 1
    real = time.monotonic
    monkeypatch.setattr(time, "monotonic", lambda: real() + cbb._TTL_S + 5)
    cbb.get_player_stats(2025)
    assert len(counter) == 2


def test_failures_are_not_cached(monkeypatch):
    counter = []

    class FlakyClient:
        def get(self, url, params=None):
            counter.append(1)
            if len(counter) == 1:
                raise RuntimeError("boom")
            return FakeResponse(_fake_payload())

    monkeypatch.setattr(cbb, "_client", lambda: FlakyClient())
    monkeypatch.setenv("DIME_LIVE_ATTEMPTS", "1")
    first = cbb.get_player_stats(2025)
    assert not first.ok
    second = cbb.get_player_stats(2025)
    assert second.ok
    assert len(counter) == 2


def test_years_cached_independently(monkeypatch):
    counter = []
    fake = FakeClient(_fake_payload(), counter)
    monkeypatch.setattr(cbb, "_client", lambda: fake)
    cbb.get_player_stats(2025)
    cbb.get_player_stats(2026)
    assert len(counter) == 2
    cbb.get_player_stats(2025)
    cbb.get_player_stats(2026)
    assert len(counter) == 2


def test_client_built_once_and_reused(monkeypatch):
    counter = []
    fake = FakeClient(_fake_payload(), counter)
    monkeypatch.setattr(cbb, "_client", lambda: fake)
    cbb._reset_cache_for_tests()
    monkeypatch.setattr(cbb, "_client", lambda: fake)
    cbb.get_player_stats(2025)
    cbb.get_player_stats(2026)
    assert len(counter) == 2


def _seed_board_warehouse(monkeypatch, tmp_path, prospect_rows, combine_rows):
    from shared import store
    path = tmp_path / "w.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "GP DOUBLE, PTS DOUBLE, REB DOUBLE, AST DOUBLE, TS_PCT DOUBLE, USG DOUBLE, "
        "_season VARCHAR)")
    for season_key, row in prospect_rows:
        con.execute(
            "INSERT INTO silver_prospect_stats VALUES (?,?,?,?,?,?,?,?,?)",
            list(row) + [season_key])
    con.execute(
        "CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, "
        "HEIGHT_WO_SHOES_FT_IN VARCHAR, WINGSPAN_FT_IN VARCHAR, _season VARCHAR)")
    for season_key, name in combine_rows:
        con.execute("INSERT INTO silver_combine VALUES (?,?,?,?)",
                    [name, "6-6", "6-10", season_key])
    con.close()
    return path


def test_board_reads_warehouse_without_live_fetch(monkeypatch, tmp_path):
    rows = [("2025", r) for r in [
        ("Alpha One", "Test U", 30.0, 20.0, 6.0, 4.0, 0.60, 25.0),
        ("Beta Two", "Other U", 30.0, 18.0, 5.0, 5.0, 0.58, 22.0),
    ]]
    rows += [("2026", r) for r in [
        ("Alpha One", "Test U", 30.0, 20.0, 6.0, 4.0, 0.60, 25.0),
        ("Beta Two", "Other U", 30.0, 18.0, 5.0, 5.0, 0.58, 22.0),
    ]]
    combine = [(k, "Alpha One") for k in ("2025", "2026")]
    _seed_board_warehouse(monkeypatch, tmp_path, rows, combine)

    def explode(year):
        raise AssertionError(f"live fetch must not run for a seeded season ({year})")

    monkeypatch.setattr(cbb, "get_player_stats", explode)
    from shared.tools.league import get_draft_board
    res = get_draft_board.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    names = {r["PLAYER"] for r in res["rows"]}
    assert names == {"Alpha One", "Beta Two"}
    alpha = next(r for r in res["rows"] if r["PLAYER"] == "Alpha One")
    assert alpha["PTS"] == 20.0
    assert alpha["HEIGHT"] == "6-6"


def test_board_falls_back_to_live_when_season_absent(monkeypatch, tmp_path):
    _seed_board_warehouse(monkeypatch, tmp_path, [], [])
    calls = []
    frame = pl.DataFrame([
        {"PLAYER_NAME": "Live Guy", "TEAM": "Live U", "GP": 30.0, "PTS": 22.0,
         "REB": 7.0, "AST": 3.0, "TS_PCT": 0.62, "USG": 27.0},
    ])

    def fake_live(year):
        calls.append(year)
        return FetchResult(frame=frame, meta=FetchMeta("barttorvik", str(year)))

    monkeypatch.setattr(cbb, "get_player_stats", fake_live)
    from shared.tools.league import get_draft_board
    res = get_draft_board.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    assert calls, "live fallback never ran for an unseeded season"
    assert any(r["PLAYER"] == "Live Guy" for r in res["rows"])


def test_warehouse_prospect_rows_none_when_table_missing(monkeypatch, tmp_path):
    from shared import store
    path = tmp_path / "w.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    duckdb.connect(str(path)).close()
    from shared.tools import league as lg
    from shared.tools.league.draft_contracts import _warehouse_prospect_rows
    assert _warehouse_prospect_rows(lg, 2025) is None


def test_board_measurements_use_complete_combine_cohort(monkeypatch, tmp_path):
    combine_names = [f"Combine {i:02d}" for i in range(35)]
    path = _seed_board_warehouse(
        monkeypatch, tmp_path, [], [("2025", name) for name in combine_names])
    con = duckdb.connect(str(path))
    try:
        ordered = [r[0] for r in con.execute(
            "SELECT PLAYER_NAME FROM silver_combine WHERE _season = '2025'").fetchall()]
        target = ordered[30]
        production = [
            (target, "Test U", 30.0, 30.0, 8.0, 5.0, 0.64, 30.0),
            *[(f"Production {i:02d}", "Other U", 30.0, 20.0 - i * 0.1,
               5.0, 4.0, 0.55, 20.0) for i in range(31)],
        ]
        for row in production:
            con.execute(
                "INSERT INTO silver_prospect_stats VALUES (?,?,?,?,?,?,?,?,?)",
                list(row) + ["2025"])
    finally:
        con.close()

    def explode(year):
        raise AssertionError("live production fetch must not run")

    monkeypatch.setattr(cbb, "get_player_stats", explode)
    from shared.tools.league import get_draft_board
    res = get_draft_board.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    assert len(ordered) == 35
    assert res["row_count"] == 30
    row = next(r for r in res["rows"] if r["PLAYER"] == target)
    assert row["HEIGHT"] == "6-6"
    assert row["WINGSPAN"] == "6-10"


def test_board_production_fallback_can_return_30_combine_rows(monkeypatch, tmp_path):
    combine_names = [f"Combine {i:02d}" for i in range(35)]
    _seed_board_warehouse(
        monkeypatch, tmp_path, [], [("2025", name) for name in combine_names])

    def blocked(year):
        return FetchResult(frame=pl.DataFrame(), meta=FetchMeta("barttorvik", str(year)),
                           ok=False, error="upstream blocked")

    monkeypatch.setattr(cbb, "get_player_stats", blocked)
    from shared.tools.league import get_draft_board
    res = get_draft_board.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    assert res["row_count"] == 30
    assert len(res["rows"]) == 30
    assert res["meta"]["total_rows"] == 35
    assert res["meta"]["capped"] is True
    assert res["meta"]["note"] == (
        "college production stats unavailable; combine measurements only")


def test_board_rank_order_surfaces_top_prospects_over_blend(monkeypatch, tmp_path):
    from shared import store
    path = tmp_path / "w.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "GP DOUBLE, PTS DOUBLE, REB DOUBLE, AST DOUBLE, TS_PCT DOUBLE, USG DOUBLE, "
        "_season VARCHAR)")
    con.execute(
        "CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, "
        "HEIGHT_WO_SHOES_FT_IN VARCHAR, WINGSPAN_FT_IN VARCHAR, _season VARCHAR)")
    con.execute(
        "CREATE TABLE silver_draft_boards (PLAYER_NAME VARCHAR, BOARD VARCHAR, "
        "\"ORDER\" DOUBLE, _season VARCHAR)")
    rows = [
        ("Blend King", "Test U", 30.0, 34.0, 8.0, 5.0, 0.65, 32.0),
        ("Ranked Star", "Other U", 30.0, 15.0, 5.0, 4.0, 0.55, 18.0),
        ("Ranked Second", "Third U", 30.0, 12.0, 4.0, 3.0, 0.52, 15.0),
    ]
    for row in rows:
        con.execute("INSERT INTO silver_prospect_stats VALUES (?,?,?,?,?,?,?,?,?)",
                    list(row) + ["2025"])
    con.execute("INSERT INTO silver_draft_boards VALUES (?,?,?,?)",
                ["Ranked Star", "big_board", 2.0, "2025"])
    con.execute("INSERT INTO silver_draft_boards VALUES (?,?,?,?)",
                ["Ranked Second", "big_board", 3.0, "2025"])
    con.execute("INSERT INTO silver_draft_boards VALUES (?,?,?,?)",
                ["Ranked Second", "mock_draft", 5.0, "2025"])
    con.close()

    def explode(year):
        raise AssertionError("live fetch must not run")

    monkeypatch.setattr(cbb, "get_player_stats", explode)
    from shared.tools.league import get_draft_board
    res = get_draft_board.invoke({"season": "2025"})
    assert res["ok"], res.get("error")
    ordered = [r["PLAYER"] for r in res["rows"]]
    assert ordered.index("Ranked Star") < ordered.index("Blend King")
    assert ordered.index("Ranked Second") < ordered.index("Blend King")
    star = next(r for r in res["rows"] if r["PLAYER"] == "Ranked Star")
    assert star["BOARD_ORDER"] == 2.0
    second = next(r for r in res["rows"] if r["PLAYER"] == "Ranked Second")
    assert second["BOARD_ORDER"] == 3.0
    king = next(r for r in res["rows"] if r["PLAYER"] == "Blend King")
    assert king["BOARD_ORDER"] is None
    assert res["meta"]["ordering"] == "big-board rank first, blend for unranked"
