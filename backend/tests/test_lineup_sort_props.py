from contextlib import contextmanager
import sys as _sys

import pandas as pd
from hypothesis import given, settings, strategies as st

from backend.shared.tools.league.leaderboards import _LINEUP_SORT, get_lineup_leaders

EX = dict(max_examples=25, deadline=None, derandomize=True)


class _FakeCur:
    def fetchdf(self):
        return pd.DataFrame()

    def fetchall(self):
        return []


class _FakeCon:
    def __init__(self, rec):
        self.rec = rec

    def execute(self, sql, params=None):
        self.rec.append(sql)
        return _FakeCur()

    def close(self):
        pass


class _FakeStore:
    def __init__(self, rec):
        self.rec = rec

    def connect(self, read_only=True):
        return _FakeCon(self.rec)


@contextmanager
def fake_store():
    rec = []
    pkg = _sys.modules["backend.shared.tools.league"]
    real = getattr(pkg, "store", None)
    pkg.store = _FakeStore(rec)
    try:
        yield rec
    finally:
        pkg.store = real


def _run(sort):
    return get_lineup_leaders.func(sort=sort, season="2024-25")


def _order_clause(sql):
    for line in sql.splitlines():
        line = line.strip()
        if line.upper().startswith("ORDER BY"):
            return line
    return None


@given(key=st.sampled_from(sorted(_LINEUP_SORT)))
@settings(**EX)
def test_valid_sorts_never_rejected_and_order_matches_map(key):
    with fake_store() as rec:
        out = _run(key)
        assert not (out.get("ok") is False and "unknown sort" in str(out.get("error", "")))
        assert rec, f"valid sort {key!r} never reached the warehouse"
        col, desc = _LINEUP_SORT[key]
        direction = "DESC" if desc else "ASC"
        clauses = [_order_clause(s) for s in rec]
        assert any(c and col in c and direction in c for c in clauses)


@given(s=st.text(alphabet=st.characters(whitelist_categories=("L", "N"), whitelist_characters="_- "), min_size=1, max_size=30))
@settings(**EX)
def test_unknown_sorts_rejected_without_warehouse_access(s):
    if s.lower() in _LINEUP_SORT or not s.strip():
        return
    with fake_store() as rec:
        out = _run(s)
        assert out.get("ok") is False
        assert "unknown sort" in str(out.get("error", ""))
        assert not rec, f"unknown sort {s!r} leaked into a warehouse query"


@given(key=st.sampled_from(sorted(_LINEUP_SORT)))
@settings(**EX)
def test_case_insensitive_resolution(key):
    with fake_store():
        out = _run(key.upper())
        assert not (out.get("ok") is False and "unknown sort" in str(out.get("error", "")))


@given(nothing=st.just(None))
@settings(**EX)
def test_default_sort_is_net_desc(nothing):
    with fake_store() as rec:
        out = _run(None)
        assert not (out.get("ok") is False and "unknown sort" in str(out.get("error", "")))
        clauses = [_order_clause(s) for s in rec]
        assert any(c and "NET_RATING" in c and "DESC" in c for c in clauses)
    with fake_store() as rec2:
        _run("net")
        clauses_explicit = [_order_clause(s) for s in rec2]
        assert [c for c in clauses if c] == [c for c in clauses_explicit if c]


def test_synonym_families_share_order_clause():
    families = {}
    for key, target in _LINEUP_SORT.items():
        families.setdefault(target, []).append(key)
    for target, keys in families.items():
        if len(keys) < 2:
            continue
        clauses = []
        for key in keys:
            with fake_store() as rec:
                _run(key)
                clauses.append(_order_clause(rec[0]))
        assert len(set(clauses)) == 1, f"synonyms {keys} produced divergent ORDER BY: {clauses}"


def test_error_lists_valid_sorts():
    out = _run("definitely_not_a_sort")
    assert out.get("ok") is False
    for key in ("net", "offensive", "defensive", "minutes", "pace"):
        assert key in out["error"]
