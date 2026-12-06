import sys
import tempfile
from pathlib import Path

import polars as pl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from shared import store
from shared.sources.base import FetchMeta, FetchResult


@pytest.fixture
def scratch_db(monkeypatch, tmp_path):
    target = tmp_path / "w.duckdb"
    old_db, old_lock = store.DB_PATH, store.LOCK_PATH
    monkeypatch.setattr(store, "DB_PATH", target)
    monkeypatch.setattr(store, "LOCK_PATH", target.parent / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    yield target
    monkeypatch.setattr(store, "DB_PATH", old_db)
    monkeypatch.setattr(store, "LOCK_PATH", old_lock)
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def save(table, frame, season="2026-27"):
    res = FetchResult(frame=frame, meta=FetchMeta(source="test", season=season))
    return store.save_frame(table, res)


def test_write_appends_player_key(scratch_db):
    n = save("t_pk", pl.DataFrame({"PLAYER_NAME": ["Paul McNeil, Jr.", "Bogdan Bogdanović"], "X": [1, 2]}))
    assert n == 2
    out = store.read_frame("t_pk")
    assert "PLAYER_KEY" in out.columns
    keys = sorted(out["PLAYER_KEY"].to_list())
    assert keys == ["bogdanbogdanovic", "paulmcneil"]


def test_player_key_column_recognizes_lowercase_and_player_variants(scratch_db):
    save("t_pk2", pl.DataFrame({"player_name": ["DaRon Holmes II"]}))
    save("t_pk3", pl.DataFrame({"PLAYER": ["Bobby Portis Jr."]}))
    assert store.read_frame("t_pk2")["PLAYER_KEY"].to_list() == ["daronholmes"]
    assert store.read_frame("t_pk3")["PLAYER_KEY"].to_list() == ["bobbyportis"]


def test_frames_without_name_columns_untouched(scratch_db):
    save("t_pk4", pl.DataFrame({"TEAM": ["BOS"], "X": [1]}))
    assert "PLAYER_KEY" not in store.read_frame("t_pk4").columns


def test_existing_player_key_not_overwritten(scratch_db):
    save("t_pk5", pl.DataFrame({"PLAYER_NAME": ["A B"], "PLAYER_KEY": ["preset"]}))
    assert store.read_frame("t_pk5")["PLAYER_KEY"].to_list() == ["preset"]


def test_idempotent_rewrite_same_keys(scratch_db):
    frame = pl.DataFrame({"PLAYER_NAME": ["Cameron Williams"], "X": [1]})
    save("t_pk6", frame)
    save("t_pk6", frame)
    out = store.read_frame("t_pk6")
    assert out.height == 1
    assert out["PLAYER_KEY"].to_list() == ["cameronwilliams"]
