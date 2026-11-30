import os
import sys

import duckdb
import pytest
import tempfile
from hypothesis import given, settings, strategies as st

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from shared.store.schema import tables, warehouse_tables_cache_clear


from contextlib import contextmanager

@contextmanager
def tmpdir():
    with tempfile.TemporaryDirectory() as d:
        from pathlib import Path
        yield Path(d)

derandom = settings(derandomize=True, max_examples=12, deadline=None)

table_name = st.from_regex(r"\At_[a-z]{3,10}\Z", fullmatch=True)


def make_warehouse(path, names):
    con = duckdb.connect(str(path))
    try:
        for name in names:
            con.execute(f'CREATE TABLE "{name}" (a INTEGER)')
    finally:
        con.close()


def raw_tables(path):
    con = duckdb.connect(str(path), read_only=True)
    try:
        return {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    finally:
        con.close()


@pytest.fixture(autouse=True)
def clear_cache():
    warehouse_tables_cache_clear()
    yield
    warehouse_tables_cache_clear()


@given(names=st.lists(table_name, min_size=1, max_size=6, unique=True))
@derandom
def test_cached_always_equals_uncached(names):
  with tmpdir() as tmp_path:
    path = tmp_path / "w.duckdb"
    make_warehouse(path, names)
    first = tables(path)
    second = tables(path)
    assert first == raw_tables(path)
    assert second == raw_tables(path)
    assert first == second


@given(names=st.lists(table_name, min_size=1, max_size=5, unique=True), extra=table_name)
@derandom
def test_adding_a_table_invalidates(names, extra):
  if extra in names:
        return
  with tmpdir() as tmp_path:
    path = tmp_path / "w.duckdb"
    make_warehouse(path, names)
    before = tables(path)
    assert extra not in before
    con = duckdb.connect(str(path))
    try:
        con.execute(f'CREATE TABLE "{extra}" (a INTEGER)')
    finally:
        con.close()
    after = tables(path)
    assert extra in after, "stale read: added table invisible after cache warm"


@given(names=st.lists(table_name, min_size=2, max_size=5, unique=True))
@derandom
def test_dropping_a_table_invalidates(names):
  with tmpdir() as tmp_path:
    path = tmp_path / "w.duckdb"
    make_warehouse(path, names)
    before = tables(path)
    victim = sorted(names)[0]
    assert victim in before
    con = duckdb.connect(str(path))
    try:
        con.execute(f'DROP TABLE "{victim}"')
    finally:
        con.close()
    after = tables(path)
    assert victim not in after, "stale read: dropped table still visible"


@given(
    first=st.lists(table_name, min_size=1, max_size=4, unique=True),
    second=st.lists(table_name, min_size=1, max_size=4, unique=True),
)
@derandom
def test_publish_swap_never_serves_stale(first, second):
  if sorted(first) == sorted(second):
        return
  with tmpdir() as tmp_path:
    path = tmp_path / "w.duckdb"
    staging = tmp_path / "staging.duckdb"
    make_warehouse(path, first)
    warm = tables(path)
    assert warm == set(first)
    make_warehouse(staging, second)
    os.replace(staging, path)
    after = tables(path)
    assert after == set(second), "stale read after publish-style atomic swap"


@given(names=st.lists(table_name, min_size=1, max_size=6, unique=True))
@derandom
def test_deterministic_and_input_never_mutated(names):
  with tmpdir() as tmp_path:
    path = tmp_path / "w.duckdb"
    make_warehouse(path, names)
    one = tables(path)
    two = tables(path)
    assert one == two
    assert one is not two, "cache must hand out copies, not the shared mutable set"
    one.add("zz_mutated")
    assert "zz_mutated" not in tables(path), "caller mutation leaked into the cache"


def test_missing_file_falls_back_cleanly(tmp_path):
    missing = tmp_path / "absent.duckdb"
    with pytest.raises(Exception):
        tables(missing)
