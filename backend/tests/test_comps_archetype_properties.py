import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.player.comps import (
    _comps_archetype, _comps_mins, _feature_stats, _score_comp_candidates)

LABELS = {"high-usage creator", "high-usage scorer", "floor general", "playmaker",
          "rim protector", "rim-running big", "rebounding big", "movement shooter",
          "secondary creator", "volume scorer", "rotation player"}

feat_val = st.one_of(
    st.floats(min_value=0, max_value=50, allow_nan=False),
    st.none(),
    st.floats(min_value=0, max_value=1, allow_nan=False),
)


@given(feats=st.fixed_dictionaries({}, optional={
    "USG_PCT": feat_val, "AST_PCT": feat_val, "TS_PCT": feat_val,
    "AST36": feat_val, "REB36": feat_val, "BLK36": feat_val,
    "FG3A36": feat_val, "PTS36": feat_val}))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_archetype_total_deterministic_known_label(feats):
    first = _comps_archetype(feats)
    assert first in LABELS
    assert _comps_archetype(feats) == first


def test_archetype_non_finite_never_crash():
    for bad in (float("nan"), float("inf"), float("-inf")):
        assert _comps_archetype({"USG_PCT": bad, "PTS36": 30}) in LABELS
        assert _comps_archetype({"REB36": bad, "BLK36": 2.0}) in LABELS


@given(raw=st.one_of(
    st.floats(min_value=0, max_value=3000, allow_nan=False),
    st.integers(min_value=0, max_value=3000),
    st.text(max_size=12)))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_comps_mins_never_negative_never_nan(raw):
    out = _comps_mins(raw)
    if out is not None:
        assert math.isfinite(out)
        assert out >= 0


def test_comps_mins_mmss_format():
    assert _comps_mins("32:30") == pytest.approx(32.5)
    assert _comps_mins("0:00") == 0.0
    assert _comps_mins("INFINITY") is None


def _pool(n, seed, corrupt_index=None):
    out = []
    for i in range(n):
        feats = {"PTS36": 8.0 + ((i * 7 + seed) % 25),
                 "REB36": 3.0 + ((i * 3 + seed) % 10),
                 "AST36": 1.0 + ((i * 5 + seed) % 9)}
        if corrupt_index is not None and i == corrupt_index:
            feats["PTS36"] = float("inf")
        out.append({"sid": i, "name": f"p{i}", "pid": i, "team": "T", "feats": feats})
    return out


@given(seed=st.integers(min_value=0, max_value=100),
       n=st.integers(min_value=4, max_value=12))
@settings(max_examples=150, deadline=None, derandomize=True)
def test_similarity_always_finite_bounded(seed, n):
    pool = _pool(n, seed)
    stats, kept, dropped = _feature_stats(pool, ["PTS36", "REB36", "AST36"])
    if not kept:
        return
    arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 3)
    for row in rows:
        assert math.isfinite(row["similarity"])
        assert 0 < row["similarity"] <= 100


@given(seed=st.integers(min_value=0, max_value=50),
       corrupt=st.integers(min_value=1, max_value=7))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_non_finite_feature_never_poisons_pool(seed, corrupt):
    pool = _pool(8, seed, corrupt_index=corrupt)
    stats, kept, dropped = _feature_stats(pool, ["PTS36", "REB36", "AST36"])
    if not kept:
        return
    arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 5)
    sims = [r["similarity"] for r in rows]
    assert all(math.isfinite(s) for s in sims)
    assert f"p{corrupt}" not in [r["PLAYER"] for r in rows]


@given(seed=st.integers(min_value=0, max_value=100))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_zero_variance_features_dropped_not_nan(seed):
    pool = _pool(6, seed)
    for e in pool:
        e["feats"]["REB36"] = 7.0
    stats, kept, dropped = _feature_stats(pool, ["PTS36", "REB36", "AST36"])
    assert "REB36" in dropped
    assert "REB36" not in stats
    for mean, sd in stats.values():
        assert math.isfinite(mean) and math.isfinite(sd) and sd > 0


@given(seed=st.integers(min_value=0, max_value=100))
@settings(max_examples=80, deadline=None, derandomize=True)
def test_feature_stats_deterministic(seed):
    pool = _pool(8, seed)
    first = _feature_stats(pool, ["PTS36", "REB36"])
    second = _feature_stats(pool, ["PTS36", "REB36"])
    assert first == second
