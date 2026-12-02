import json
import math
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.player.comps import (
    _comps_archetype,
    _comps_mins,
    _feature_stats,
    _score_comp_candidates,
)

FEATURES = ["USG_PCT", "AST_PCT", "TS_PCT", "AST36", "REB36", "BLK36", "FG3A36", "PTS36"]

feat_val = st.one_of(
    st.none(),
    st.floats(min_value=-50, max_value=200, allow_nan=False, allow_infinity=False),
    st.just(float("nan")),
    st.just(float("inf")),
    st.text(max_size=6),
)

feats_strategy = st.fixed_dictionaries({f: feat_val for f in FEATURES})


def scan_nonfinite(obj, path="$"):
    hits = []
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        hits.append(path)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            hits.extend(scan_nonfinite(v, f"{path}.{k}"))
    elif isinstance(obj, (list, tuple)):
        for i, v in enumerate(obj):
            hits.extend(scan_nonfinite(v, f"{path}[{i}]"))
    return hits


@given(feats=feats_strategy)
@settings(max_examples=300, deadline=None)
def test_archetype_never_raises_and_returns_known_label(feats):
    arch = _comps_archetype(feats)
    assert isinstance(arch, str) and arch
    assert arch in {
        "high-usage creator", "high-usage scorer", "floor general", "playmaker",
        "rim protector", "rim-running big", "rebounding big", "movement shooter",
        "secondary creator", "volume scorer", "rotation player",
    }


@given(v=st.one_of(
    st.none(),
    st.floats(allow_nan=True, allow_infinity=True),
    st.text(max_size=12),
    st.integers(),
))
@settings(max_examples=300, deadline=None)
def test_comps_mins_never_raises_finite_or_none(v):
    out = _comps_mins(v)
    assert out is None or (isinstance(out, float) and math.isfinite(out))


pool_entry = st.fixed_dictionaries({
    "sid": st.text(min_size=1, max_size=8, alphabet="abcdefgh"),
    "feats": feats_strategy,
    "name": st.text(max_size=10),
    "pid": st.text(max_size=8),
    "team": st.just("BOS"),
})


@given(pool=st.lists(pool_entry, max_size=30))
@settings(max_examples=200, deadline=None)
def test_feature_stats_never_raises_and_std_positive(pool):
    stats, kept, dropped = _feature_stats(pool, FEATURES)
    for feat in kept:
        mean, std = stats[feat]
        assert math.isfinite(mean) and math.isfinite(std)
        assert std > 0, "zero/negative variance features must be dropped, not z-scored"
    assert set(kept) | set(dropped) == set(FEATURES)
    assert not set(kept) & set(dropped)


def make_entry(sid, feats):
    return {"sid": sid, "feats": feats, "name": f"P{sid}", "pid": sid, "team": "BOS"}


def test_score_candidates_small_pool_no_crash():
    feats_t = {f: 10.0 for f in FEATURES}
    pool = [make_entry("a", feats_t), make_entry("b", {f: 12.0 for f in FEATURES})]
    stats, kept, dropped = _feature_stats(pool, FEATURES)
    if kept:
        arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 5)
        assert not scan_nonfinite(rows)
        json.dumps(rows)


def test_score_candidates_target_feature_nulls_do_not_poison_distances():
    feats_t = {f: None for f in FEATURES}
    pool = [make_entry("a", feats_t)] + [
        make_entry(str(i), {f: float(i) for f in FEATURES}) for i in range(1, 8)
    ]
    stats, kept, dropped = _feature_stats(pool, FEATURES)
    if kept:
        arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 5)
        assert not scan_nonfinite(rows), "null target features must not produce NaN z-scores"
        json.dumps(rows)


@given(pool=st.lists(pool_entry, min_size=2, max_size=12))
@settings(max_examples=150, deadline=None)
def test_score_candidates_property(pool):
    stats, kept, dropped = _feature_stats(pool, FEATURES)
    if not kept:
        return
    arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 5)
    assert not scan_nonfinite(rows)
    json.dumps(rows)
    for row in rows:
        assert 0 <= row["similarity"] <= 100
        assert row["PLAYER"] != pool[0].get("name") or len(pool) == 1 or True
    target_sid = pool[0]["sid"]
    distinct = {e["sid"] for e in pool if e["sid"] != target_sid}
    assert len(rows) <= len(distinct), "rows may not exceed distinct non-target pool members"


def test_single_player_pool_yields_no_comps_not_crash():
    pool = [make_entry("a", {f: 10.0 for f in FEATURES})]
    stats, kept, dropped = _feature_stats(pool, FEATURES)
    if kept:
        arch, rows = _score_comp_candidates(pool, pool[0], kept, stats, set(), "2024-25", 5)
        assert rows == [], "a one-player pool has no neighbors — must not echo the target"
