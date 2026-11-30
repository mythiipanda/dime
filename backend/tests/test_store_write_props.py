import contextlib
import sys
import tempfile
from pathlib import Path

import polars as pl
from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources.base import FetchMeta, FetchResult

TABLE = "test_store_write_props"


@contextlib.contextmanager
def scratch():
    with tempfile.TemporaryDirectory() as td:
        old_db, old_lock = store.DB_PATH, store.LOCK_PATH
        store.DB_PATH = Path(td) / "wh.duckdb"
        store.LOCK_PATH = Path(td) / ".write.lock"
        store.warehouse_tables_cache_clear()
        store.warehouse_pool_clear()
        try:
            yield
        finally:
            store.DB_PATH, store.LOCK_PATH = old_db, old_lock
            store.warehouse_tables_cache_clear()
            store.warehouse_pool_clear()


def _frame(keys: list[int], val: int) -> pl.DataFrame:
    return pl.DataFrame({"K": keys, "V": [val] * len(keys)})


def _res(keys: list[int], val: int, season: str) -> FetchResult:
    return FetchResult(
        frame=_frame(keys, val),
        meta=FetchMeta(source="prop", season=season,
                       fetched_at="2026-01-01T00:00:00"))


def _rows() -> list[tuple]:
    try:
        frame = store.read_frame(TABLE)
    except Exception:
        return []
    return sorted((r["K"], r["V"], r["_season"], r["_entity"])
                  for r in frame.to_dicts())


seasons = st.sampled_from(["2024-25", "2025-26", "2026-27"])
entities = st.sampled_from(["", "league", "team:BOS", "season:2024-25"])
keylists = st.lists(st.integers(min_value=1, max_value=9999),
                    min_size=1, max_size=8, unique=True)


@settings(max_examples=60, deadline=None)
@given(keys=keylists, val=st.integers(min_value=0, max_value=100),
       season=seasons, entity=entities)
def test_double_save_frame_identical_rows(keys, val, season, entity):
    with scratch():
        store.save_frame(TABLE, _res(keys, val, season), entity=entity)
        first = _rows()
        store.save_frame(TABLE, _res(keys, val, season), entity=entity)
        assert _rows() == first


@settings(max_examples=60, deadline=None)
@given(keys=keylists, val=st.integers(min_value=0, max_value=100),
       season=seasons)
def test_entity_isolation_write_b_never_disturbs_entity_a(keys, val, season):
    with scratch():
        store.write_unit(TABLE, _frame(keys, val), season, "prop", "entA",
                         "_season = ? AND _entity = ?", [season, "entA"])
        before = _rows()
        store.write_unit(TABLE, _frame(keys, val + 1), season, "prop", "entB",
                         "_season = ? AND _entity = ?", [season, "entB"])
        after = _rows()
        a_rows_before = [r for r in before if r[3] == "entA"]
        a_rows_after = [r for r in after if r[3] == "entA"]
        assert a_rows_before == a_rows_after
        assert len(after) == len(before) + len(keys)


@settings(max_examples=60, deadline=None)
@given(keys=keylists, val=st.integers(min_value=0, max_value=100),
       season=seasons, entity=entities)
def test_replace_never_duplicates_keys(keys, val, season, entity):
    with scratch():
        store.save_frame(TABLE, _res(keys, val, season), entity=entity)
        store.save_frame(TABLE, _res(keys[:1] or keys, val + 1, season),
                         entity=entity)
        rows = _rows()
        scoped = [r for r in rows if r[2] == season and r[3] == entity]
        assert len(scoped) == len(keys[:1] or keys)


@settings(max_examples=60, deadline=None)
@given(keys=keylists, val=st.integers(min_value=0, max_value=100),
       entity=entities)
def test_season_isolation_other_seasons_untouched(keys, val, entity):
    with scratch():
        store.save_frame(TABLE, _res(keys, val, "2024-25"), entity=entity)
        store.save_frame(TABLE, _res(keys, val + 1, "2025-26"), entity=entity)
        rows = _rows()
        s1 = [r for r in rows if r[2] == "2024-25"]
        assert len(s1) == len(keys)
        store.save_frame(TABLE, _res(keys[:1] or keys, val + 2, "2025-26"),
                         entity=entity)
        rows2 = _rows()
        s1_after = [r for r in rows2 if r[2] == "2024-25"]
        assert s1 == s1_after


@settings(max_examples=60, deadline=None)
@given(keys=keylists, entity=entities)
def test_write_unit_empty_frame_preserves_existing(keys, entity):
    with scratch():
        store.write_unit(TABLE, _frame(keys, 7), "2024-25", "prop", entity,
                         "_season = ? AND _entity = ?", ["2024-25", entity])
        before = _rows()
        n = store.write_unit(TABLE, pl.DataFrame({"K": [], "V": []}),
                             "2024-25", "prop", entity,
                             "_season = ? AND _entity = ?", ["2024-25", entity])
        assert n == 0
        assert _rows() == before
