import sys
from pathlib import Path

import polars as pl
import pytest


from scripts import seed_history as sh
from shared import store


@pytest.fixture()
def scratch(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "wh.duckdb")
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    monkeypatch.setattr(sh, "DATA", tmp_path / "history")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield tmp_path
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _fake_fetch(rows_by_year: dict[int, int]):
    def fetch(url: str, dest: Path) -> bool:
        year = int(url.split("_")[-1].split(".")[0][-4:])
        n = rows_by_year.get(year, 0)
        if not n:
            return False
        pl.DataFrame({"PLAYER_ID": list(range(n)),
                      "SEASON_ID": [year] * n}).write_parquet(dest)
        return True
    return fetch


def _run(monkeypatch, seasons: str, force: bool = False) -> None:
    argv = ["seed_history.py", "--seasons", seasons]
    if force:
        argv.append("--force")
    monkeypatch.setattr(sys, "argv", argv)
    sh.main()


def _table_count(table: str) -> int:
    return store.read_frame(table).height


def test_rerun_same_seasons_identical_counts_zero_duplicates(
        scratch, monkeypatch) -> None:
    monkeypatch.setattr(sh, "fetch", _fake_fetch({2022: 5, 2023: 7}))
    _run(monkeypatch, "2022,2023")
    first = {t: _table_count(t) for t in sh.FILES}
    _run(monkeypatch, "2022,2023")
    second = {t: _table_count(t) for t in sh.FILES}
    assert first == second
    for t in sh.FILES:
        dupes = store.read_frame(t).group_by("PLAYER_ID", "_season").len()
        assert (dupes["len"] == 1).all() or dupes.height == 0


def test_subset_rerun_preserves_other_seasons(scratch, monkeypatch) -> None:
    monkeypatch.setattr(sh, "fetch", _fake_fetch({2022: 5, 2023: 7}))
    _run(monkeypatch, "2022,2023")
    assert _table_count("silver_hist_gamelogs") == 12
    _run(monkeypatch, "2022")
    assert _table_count("silver_hist_gamelogs") == 12


def test_refetch_replaces_season_rows_not_appends(scratch, monkeypatch) -> None:
    frames = {2022: 5}
    monkeypatch.setattr(sh, "fetch", _fake_fetch(frames))
    _run(monkeypatch, "2022")
    assert _table_count("silver_hist_standings") == 5
    frames[2022] = 4
    _run(monkeypatch, "2022", force=True)
    assert _table_count("silver_hist_standings") == 4


def test_default_years_follow_dynamic_current_end_year(monkeypatch) -> None:
    monkeypatch.setattr(sh, "current_end_year", lambda: 2027)
    assert sh.default_years() == [2022, 2023, 2024, 2025, 2026, 2027]
    assert sh.parse_years(None) == sh.default_years()
    monkeypatch.setattr(sh, "current_end_year", lambda: 2028)
    assert sh.default_years()[-1] == 2028


def _season_count(table: str, season: str) -> int:
    return store.read_frame(table, "_season = ?", [season]).height


def test_current_season_refetches_and_replaces_growing_rows(
        scratch, monkeypatch) -> None:
    monkeypatch.setattr(sh, "current_end_year", lambda: 2023)
    frames = {2022: 5, 2023: 7}
    calls = []
    fake = _fake_fetch(frames)

    def fetch(url: str, dest: Path) -> bool:
        calls.append(url)
        return fake(url, dest)

    monkeypatch.setattr(sh, "fetch", fetch)
    _run(monkeypatch, "2022,2023")
    assert _season_count("silver_hist_gamelogs", "2022-23") == 7
    calls.clear()
    frames[2023] = 10
    _run(monkeypatch, "2022,2023")
    assert _season_count("silver_hist_gamelogs", "2021-22") == 5
    assert _season_count("silver_hist_gamelogs", "2022-23") == 10
    assert len(calls) == len(sh.FILES)
    assert all(url.endswith("_2023.parquet") for url in calls)


def test_refresh_download_bypasses_and_restores_cache(
        scratch, monkeypatch, tmp_path) -> None:
    dest = tmp_path / "current.parquet"
    dest.write_bytes(b"stale")
    seen = []

    def fresh_fetch(url: str, path: Path) -> bool:
        seen.append(path.exists())
        path.write_bytes(b"fresh")
        return True

    monkeypatch.setattr(sh, "fetch", fresh_fetch)
    assert sh.download("https://example.test/current.parquet", dest, refresh=True)
    assert seen == [False]
    assert dest.read_bytes() == b"fresh"
    assert not dest.with_name(dest.name + ".cached").exists()

    dest.write_bytes(b"cached")
    monkeypatch.setattr(sh, "fetch", lambda url, path: False)
    assert not sh.download("https://example.test/current.parquet", dest, refresh=True)
    assert dest.read_bytes() == b"cached"


def _possession_frame() -> pl.DataFrame:
    rows = []
    for possession in range(1, 4):
        rows.append({
            "game_id": "0022300001",
            "period": 1,
            "possession_number": possession,
            "offense_team_id": 1 if possession % 2 else 2,
            "points": 0,
            "start_seconds_remaining": 600.0,
            "off_player_1": 1,
            "off_player_2": 2,
            "off_player_3": 3,
            "off_player_4": 4,
            "off_player_5": 5,
            "def_player_1": 6,
            "def_player_2": 7,
            "def_player_3": 8,
            "def_player_4": 9,
            "def_player_5": 10,
            "is_garbage_time": False,
        })
    rows.append({
        "game_id": "0022300001",
        "period": 4,
        "possession_number": 100,
        "offense_team_id": 1,
        "points": 12,
        "start_seconds_remaining": 300.0,
        "off_player_1": 11,
        "off_player_2": 12,
        "off_player_3": 13,
        "off_player_4": 14,
        "off_player_5": 15,
        "def_player_1": 16,
        "def_player_2": 17,
        "def_player_3": 18,
        "def_player_4": 19,
        "def_player_5": 20,
        "is_garbage_time": False,
    })
    return pl.DataFrame(rows)


def test_possessions_keep_inhouse_garbage_semantics(scratch, monkeypatch) -> None:
    frame = _possession_frame()

    def fetch(url: str, dest: Path) -> bool:
        frame.write_parquet(dest)
        return True

    monkeypatch.setattr(sh, "fetch", fetch)
    _run(monkeypatch, "2024")
    out = store.read_frame("silver_hist_possessions").sort("possession_number")
    assert out["is_garbage_time"].to_list() == ["false"] * 4
    assert out["garbage"].to_list() == [0, 0, 0, 1]
