import contextlib
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import polars as pl
import pytest

from shared import store
from shared.store import queries
from shared.sources.base import FetchMeta, FetchResult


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


def _result(rows, season="2025-26"):
    frame = pl.DataFrame({"name": rows})
    return FetchResult(frame=frame, meta=FetchMeta(source="test", season=season))


def test_partial_replace_refused():
    with scratch():
        big = _result([f"p{i}" for i in range(40)])
        assert queries.save_frame("t_guard1", big, entity="e1") == 40
        partial = _result([f"p{i}" for i in range(10)])
        with pytest.raises(queries.ReplaceShrinkRefusal):
            queries.save_frame("t_guard1", partial, entity="e1")
        df = queries.read_frame("t_guard1")
        assert df.height == 40


def test_comparable_replace_passes():
    with scratch():
        big = _result([f"p{i}" for i in range(40)])
        assert queries.save_frame("t_guard2", big, entity="e1") == 40
        close = _result([f"p{i}" for i in range(35)])
        assert queries.save_frame("t_guard2", close, entity="e1") == 35
        assert queries.read_frame("t_guard2").height == 35


def test_small_slices_unguarded():
    with scratch():
        small = _result([f"p{i}" for i in range(10)])
        assert queries.save_frame("t_guard3", small, entity="e1") == 10
        tiny = _result(["only-one"])
        assert queries.save_frame("t_guard3", tiny, entity="e1") == 1


def test_explicit_opt_out_allows():
    with scratch():
        big = _result([f"p{i}" for i in range(40)])
        assert queries.save_frame("t_guard4", big, entity="e1") == 40
        partial = _result([f"p{i}" for i in range(5)])
        assert queries.save_frame("t_guard4", partial, entity="e1",
                                  allow_replace_shrink=True) == 5


def test_distinct_entities_independent():
    with scratch():
        big = _result([f"p{i}" for i in range(40)])
        queries.save_frame("t_guard5", big, entity="e1")
        queries.save_frame("t_guard5", big, entity="e2")
        small = _result(["solo"])
        assert queries.save_frame("t_guard5", small, entity="new-entity") == 1
        df = queries.read_frame("t_guard5")
        assert df.height == 81
