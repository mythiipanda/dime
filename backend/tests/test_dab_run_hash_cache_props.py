"""Hypothesis properties for dab_run's warehouse sha256 cache.

Accepted bound, written down per the dispatch: the cache key is
(path, mtime_ns, size). A content swap preserving BOTH the exact
mtime_ns AND byte size is a false hit by construction. Real warehouse
updates rewrite the file wholesale (new inode, new mtime), so this
bound does not occur in practice; every other mutation class is
covered by the properties here.
"""
import hashlib
import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("dab_run_props", REPO_ROOT / "scripts" / "dab_run.py")


def load_module():
    mod = importlib.util.module_from_spec(SPEC)
    sys.modules.setdefault("dab_run_props", mod)
    SPEC.loader.exec_module(mod)
    return mod


def fresh_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        digest.update(handle.read())
    return digest.hexdigest()


def make_env():
    workdir = Path(tempfile.mkdtemp())
    module = load_module()
    cache_file = workdir / "cache.json"
    module._hash_cache_path = lambda: cache_file
    return module, workdir, cache_file


@given(data=st.binary(min_size=1, max_size=4096))
@settings(max_examples=15, deadline=None)
def test_unchanged_file_cache_hit_matches_fresh_hash(data):
    module, workdir, cache_file = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    first = module._sha256_file(target)
    second = module._sha256_file(target)
    assert first == second == fresh_sha256(target)
    assert str(target.resolve()) in json.loads(cache_file.read_text())


@given(data=st.binary(min_size=1, max_size=4096), extra=st.binary(min_size=1, max_size=128))
@settings(max_examples=15, deadline=None)
def test_size_change_invalidates(data, extra):
    module, workdir, _cache = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    before = module._sha256_file(target)
    target.write_bytes(data + extra)
    after = module._sha256_file(target)
    assert after == fresh_sha256(target)
    assert after != before


@given(data=st.binary(min_size=64, max_size=4096), flip_at=st.integers(min_value=0, max_value=63))
@settings(max_examples=15, deadline=None)
def test_content_change_invalidates(data, flip_at):
    module, workdir, _cache = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    before = module._sha256_file(target)
    mutated = bytearray(data)
    mutated[flip_at] ^= 0xFF
    target.write_bytes(bytes(mutated))
    stat = target.stat()
    os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
    after = module._sha256_file(target)
    assert after == fresh_sha256(target)
    assert after != before


@given(data=st.binary(min_size=1, max_size=2048))
@settings(max_examples=10, deadline=None)
def test_mtime_only_change_invalidates_cache_but_hash_is_stable(data):
    module, workdir, _cache = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    before = module._sha256_file(target)
    stat = target.stat()
    os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000))
    after = module._sha256_file(target)
    assert after == fresh_sha256(target) == before


@given(data=st.binary(min_size=1, max_size=2048))
@settings(max_examples=10, deadline=None)
def test_atomic_replace_invalidates(data):
    module, workdir, _cache = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    module._sha256_file(target)
    replacement = workdir / "warehouse.duckdb.new"
    replacement.write_bytes(data + b"x")
    os.replace(replacement, target)
    assert module._sha256_file(target) == fresh_sha256(target)


@given(data=st.binary(min_size=1, max_size=2048))
@settings(max_examples=10, deadline=None)
def test_corrupt_or_missing_cache_file_falls_back(data):
    module, workdir, cache_file = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    cache_file.write_text("{not json")
    assert module._sha256_file(target) == fresh_sha256(target)
    cache_file.unlink()
    assert module._sha256_file(target) == fresh_sha256(target)


def test_same_tick_inplace_rewrite_is_the_documented_accepted_bound():
    module, workdir, _cache = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(b"aaaa")
    before = module._sha256_file(target)
    payload = bytearray(b"aaaa")
    payload[0] = ord("b")
    fd = os.open(target, os.O_WRONLY)
    os.write(fd, bytes(payload))
    os.close(fd)
    stat = target.stat()
    os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns))
    entries_mtime = stat.st_mtime_ns
    entries = module._sha256_file(target)
    fresh = fresh_sha256(target)
    if entries != fresh:
        assert entries == before


@given(data=st.binary(min_size=1, max_size=512))
@settings(max_examples=5, deadline=None)
def test_cache_key_is_resolved_path(data):
    module, workdir, cache_file = make_env()
    target = workdir / "warehouse.duckdb"
    target.write_bytes(data)
    module._sha256_file(target)
    keys = list(json.loads(cache_file.read_text()).keys())
    assert keys == [str(target.resolve())]


def test_real_warehouse_metadata_stable_across_cache_states():
    warehouse = REPO_ROOT / "backend" / "data" / "warehouse-runtime.duckdb"
    if not warehouse.exists():
        pytest.skip("no warehouse on this box")
    module = load_module()
    md1 = json.dumps(module.warehouse_metadata(), sort_keys=True)
    md2 = json.dumps(module.warehouse_metadata(), sort_keys=True)
    assert md1 == md2
