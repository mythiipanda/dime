import sys
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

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
