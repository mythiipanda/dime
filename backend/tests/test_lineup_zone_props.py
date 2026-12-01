import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.lineup import _ratings, _dedupe_lineup_rows, _canon_row_key, _flags
from shared.tools.zone import (
    ZONE_KEYS,
    aggregate_zones,
    league_baselines,
    season_year,
    zone_of,
)

finite_floats = st.floats(allow_nan=False, allow_infinity=False, min_value=-1e6, max_value=1e6)
any_floats = st.floats()


@given(x=any_floats, y=any_floats, value=st.one_of(st.integers(-5, 10), st.none()))
@settings(max_examples=600)
def test_zone_of_never_crashes_and_always_valid(x, y, value):
    z = zone_of(x, y, value)
    assert z in ZONE_KEYS


@given(x=finite_floats, y=finite_floats)
@settings(max_examples=400)
def test_zone_of_threes_never_rim(x, y):
    assert zone_of(x, y, 3) in ("corner_3", "atb_3")


@given(x=finite_floats, y=finite_floats)
@settings(max_examples=400)
def test_zone_of_corner_requires_absx(x, y):
    z = zone_of(x, y, 3)
    if z == "corner_3":
        assert abs(x) >= 220


@given(x=finite_floats, y=finite_floats)
@settings(max_examples=400)
def test_zone_of_close_twos_at_rim(x, y):
    dist = math.hypot(x, y) / 10.0
    z = zone_of(x, y, 2)
    if dist < 8.0:
        assert z == "rim"
    elif dist < 14.0:
        assert z in ("rim", "short_mid")


def shot_strategy():
    return st.fixed_dictionaries({
        "team_id": st.integers(1, 2**31),
        "team_abbr": st.text("ABCDEFGHIJ", min_size=3, max_size=3),
        "x": finite_floats,
        "y": finite_floats,
        "shot_value": st.integers(0, 4),
        "made": st.booleans(),
    })


@given(shots=st.lists(shot_strategy(), max_size=120))
@settings(max_examples=200)
def test_aggregate_zones_conserves_attempts(shots):
    teams = aggregate_zones(shots)
    total = sum(z["fga"] for t in teams.values() for z in t["zones"].values())
    assert total == len(shots)


@given(shots=st.lists(shot_strategy(), max_size=120))
@settings(max_examples=200)
def test_aggregate_zones_made_bounded(shots):
    teams = aggregate_zones(shots)
    for t in teams.values():
        for z in t["zones"].values():
            assert 0 <= z["fgm"] <= z["fga"]
            assert 0 <= z["three_made"] <= z["fgm"]
        assert set(t["zones"].keys()) == set(ZONE_KEYS)


def test_aggregate_zones_empty():
    assert aggregate_zones([]) == {}


@given(shots=st.lists(shot_strategy(), max_size=120))
@settings(max_examples=200)
def test_league_baselines_no_nan(shots):
    teams = aggregate_zones(shots)
    base = league_baselines(teams)
    assert set(base.keys()) == set(ZONE_KEYS)
    share_sum = 0.0
    for key in ZONE_KEYS:
        b = base[key]
        assert math.isfinite(b["share"])
        assert math.isfinite(b["efg"])
        assert 0.0 <= b["share"] <= 1.0
        assert 0.0 <= b["efg"] <= 1.51
        share_sum += b["share"]
    total_fga = sum(z["fga"] for t in teams.values() for z in t["zones"].values())
    if total_fga:
        assert abs(share_sum - 1.0) < 0.01
    else:
        assert share_sum == 0.0


def test_league_baselines_empty():
    base = league_baselines({})
    for key in ZONE_KEYS:
        assert base[key]["share"] == 0.0
        assert base[key]["efg"] == 0.0


@given(pf=finite_floats, off_poss=st.integers(-100, 2000), pa=finite_floats, def_poss=st.integers(-100, 2000))
@settings(max_examples=500)
def test_ratings_zero_possession_guard(pf, off_poss, pa, def_poss):
    r = _ratings(pf, off_poss, pa, def_poss)
    for v in r.values():
        assert math.isfinite(v)
    if off_poss <= 0 or def_poss <= 0:
        assert r["OFF_RATING"] == 0.0
        assert r["DEF_RATING"] == 0.0
        assert r["NET_RATING"] == 0.0
    else:
        assert abs(r["NET_RATING"] - (r["OFF_RATING"] - r["DEF_RATING"])) <= 0.2


@given(pf=st.floats(0, 5000, allow_nan=False), poss=st.integers(1, 2000))
@settings(max_examples=300)
def test_ratings_possession_weighted_scaling(pf, poss):
    r1 = _ratings(pf, poss, pf, poss)
    r2 = _ratings(2 * pf, poss, pf, poss)
    assert r2["OFF_RATING"] >= r1["OFF_RATING"]
    assert abs(r1["NET_RATING"]) <= 0.11


def row_strategy():
    return st.fixed_dictionaries({
        "GROUP_ID": st.text("abcdefghij", min_size=1, max_size=1),
        "MIN": st.floats(0, 4000, allow_nan=False),
        "_fetched_at": st.text("0123456789T:-", min_size=10, max_size=10),
    })


@given(rows=st.lists(row_strategy(), max_size=80))
@settings(max_examples=200)
def test_dedupe_unique_and_lossless_groups(rows):
    out = _dedupe_lineup_rows(rows)
    ids = [str(r.get("GROUP_ID") or "") for r in out]
    assert len(ids) == len(set(ids))
    assert set(ids) == {str(r.get("GROUP_ID") or "") for r in rows}


def test_dedupe_empty():
    assert _dedupe_lineup_rows([]) == []
    assert _dedupe_lineup_rows(None) == []


@given(rows=st.lists(row_strategy(), min_size=2, max_size=60))
@settings(max_examples=200)
def test_dedupe_keeps_max_minutes(rows):
    out = _dedupe_lineup_rows(rows)
    by_gid = {}
    for r in rows:
        gid = str(r.get("GROUP_ID") or "")
        by_gid.setdefault(gid, []).append(r)
    for o in out:
        gid = str(o.get("GROUP_ID") or "")
        keys = [_canon_row_key(r) for r in by_gid[gid]]
        assert _canon_row_key(o) == max(keys)


@given(
    poss=st.integers(-10, 500),
    blowout=st.floats(0.0, 1.0, allow_nan=False),
    min_poss=st.integers(1, 200),
    estimated=st.booleans(),
)
@settings(max_examples=400)
def test_flags_tiny_sample_iff_below_floor(poss, blowout, min_poss, estimated):
    flags = _flags(poss, blowout, min_poss, estimated)
    tiny = any(f.startswith("tiny-sample") for f in flags)
    assert tiny == (poss < min_poss)
    assert any("estimated" in f for f in flags) == estimated


@pytest.mark.parametrize("season,expected", [
    ("2024-25", 2025),
    ("2025-26", 2026),
    ("2009-10", 2010),
])
def test_season_year_rollover_boundary(season, expected):
    assert season_year(season) == expected


def test_season_year_out_of_coverage_raises():
    from shared.tools._core import InvalidSeasonError
    with pytest.raises(InvalidSeasonError):
        season_year("1999-00")
