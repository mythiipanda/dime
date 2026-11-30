import math
import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.team.lineups_rotations import (
    _poss_unit, _lineup_key, _tier_players, _closing_candidates,
    _avg_diff, _rotation_minute_share, _most_used_unit_share,
    _thin_rotation_flags,
)
from shared.tools.player.scouting import _card_stat, _card_pct, _eval_tier


def rng(seed):
    return random.Random(seed)


def make_poss_row(r, team_involved=True, none_player=False):
    off_tid = r.randint(1, 30)
    def_tid = r.randint(1, 30)
    while def_tid == off_tid:
        def_tid = r.randint(1, 30)
    pts = r.choice([0, 1, 2, 3, 4])
    off = [r.randint(1000, 99999) for _ in range(5)]
    dfn = [r.randint(1000, 99999) for _ in range(5)]
    if none_player:
        off[r.randint(0, 4)] = None
    return (off_tid, def_tid, pts, *off, *dfn)


def test_poss_unit_points_conserved():
    for seed in range(30):
        r = rng(seed)
        row = make_poss_row(r)
        for team in (row[0], row[1]):
            unit, pf, pa = _poss_unit(row, team)
            assert unit is not None
            assert pf + pa == row[2], f"points not conserved: pf={pf} pa={pa} pts={row[2]}"


def test_poss_unit_sorted_five_tuple():
    for seed in range(30):
        r = rng(seed + 1000)
        row = make_poss_row(r)
        unit, pf, pa = _poss_unit(row, row[0])
        assert unit is not None
        assert len(unit) == 5
        assert list(unit) == sorted(unit)
        assert all(isinstance(v, int) for v in unit)


def test_poss_unit_uninvolved_team_yields_none():
    for seed in range(20):
        r = rng(seed + 2000)
        row = make_poss_row(r)
        other = 999999
        assert other not in (row[0], row[1])
        unit, pf, pa = _poss_unit(row, other)
        assert unit is None
        assert pf == 0 and pa == 0


def test_poss_unit_none_player_yields_none():
    for seed in range(20):
        r = rng(seed + 3000)
        row = make_poss_row(r, none_player=True)
        unit, pf, pa = _poss_unit(row, row[0])
        assert unit is None


def test_poss_unit_offense_gets_points_defense_zero():
    row = (10, 20, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
    _, pf, pa = _poss_unit(row, 10)
    assert (pf, pa) == (3, 0)
    _, pf, pa = _poss_unit(row, 20)
    assert (pf, pa) == (0, 3)


def test_lineup_key_valid_sorted_or_none():
    for seed in range(40):
        r = rng(seed + 4000)
        ids = [str(r.randint(100, 99999)) for _ in range(r.choice([3, 4, 5, 6]))]
        key = _lineup_key({"GROUP_ID": "-".join(ids)})
        if len(ids) == 5:
            assert key is not None
            assert len(key) == 5
            assert list(key) == sorted(key)
        else:
            assert key is None


def test_lineup_key_never_raises_on_garbage():
    garbage = [None, "", "abc", "-", "1-2-3-4-5-6-7", "1-2-x-4-5", {}, [], 0, "-1--2--3--4--5-"]
    for g in garbage:
        key = _lineup_key({"GROUP_ID": g})
        assert key is None or (len(key) == 5 and list(key) == sorted(key))
    assert _lineup_key({}) is None


def test_lineup_key_order_invariant():
    key_a = _lineup_key({"GROUP_ID": "5-4-3-2-1"})
    key_b = _lineup_key({"GROUP_ID": "1-2-3-4-5"})
    assert key_a == key_b == (1, 2, 3, 4, 5)


def make_players(r, n):
    return [{"GP": r.randint(0, 82), "MPG": round(r.uniform(0, 40), 1), "MIN": round(r.uniform(0, 3000), 1),
             "PLAYER_ID": 1000 + i} for i in range(n)]


def test_tier_players_partition_and_bounds():
    for seed in range(30):
        r = rng(seed + 5000)
        players = make_players(r, r.randint(0, 18))
        tiers = _tier_players(players)
        total = len(tiers["core"]) + len(tiers["bench"]) + len(tiers["fringe"])
        assert total <= len(players)
        assert len(tiers["core"]) <= 5
        assert len(tiers["bench"]) <= 5
        assert len(tiers["fringe"]) <= 5
        ids = [id(p) for t in tiers.values() for p in t]
        assert len(ids) == len(set(ids)), "player appears in two tiers"


def test_rotation_minute_share_bounded():
    for seed in range(30):
        r = rng(seed + 6000)
        players = make_players(r, r.randint(1, 15))
        tiers = _tier_players(players)
        share = _rotation_minute_share(tiers)
        assert 0.0 <= share <= 1.0, f"share {share} out of bounds"
        assert not math.isnan(share)


def test_most_used_unit_share_bounded():
    for seed in range(30):
        r = rng(seed + 7000)
        units = [{"EST_MIN": round(r.uniform(0, 500), 1)} for _ in range(r.randint(0, 12))]
        share = _most_used_unit_share(units)
        assert 0.0 <= share <= 1.0 + 1e-9
        assert not math.isnan(share)


def test_avg_diff_none_without_cached():
    rows = [{"CACHED": False, "DIFF": 5.0}, {"CACHED": None, "DIFF": 3.0}, {"DIFF": "x"}]
    assert _avg_diff(rows) is None
    assert _avg_diff([]) is None


def test_avg_diff_mean_within_input_range():
    for seed in range(25):
        r = rng(seed + 8000)
        vals = [r.uniform(-20, 20) for _ in range(r.randint(1, 8))]
        rows = [{"CACHED": True, "DIFF": v} for v in vals]
        out = _avg_diff(rows)
        assert out is not None
        assert min(vals) - 0.1 <= out <= max(vals) + 0.1
        assert not math.isnan(out)


def test_closing_candidates_distinct_and_capped():
    for seed in range(25):
        r = rng(seed + 9000)
        units = [{"GROUP_NAME": f"unit-{i % 4}", "poss": r.randint(0, 300),
                  "NET_RATING": round(r.uniform(-20, 20), 1)} for i in range(12)]
        out = _closing_candidates(units, 5, 100)
        assert len(out) <= 5
        names = [u.get("GROUP_NAME") for u in out]
        assert len(names) == len(set(names)), "duplicate units in closing candidates"


def test_thin_rotation_flags_never_raises():
    for seed in range(20):
        r = rng(seed + 10000)
        players = make_players(r, r.randint(0, 15))
        flags = _thin_rotation_flags(
            players=players, most_used_share=r.uniform(0, 1),
            bench_diffs=[r.uniform(-10, 10) for _ in range(r.randint(0, 6))],
            cached_onoff=r.randint(0, 10))
        assert isinstance(flags, list)
        assert all(isinstance(f, str) for f in flags)
        assert all("nan" not in f.lower() for f in flags)


def test_card_pct_never_leaks_nan():
    for bad in [float("nan"), float("inf"), float("-inf")]:
        out = _card_pct({"FG_PCT": bad}, "FG_PCT")
        assert "nan" not in out.lower(), f"NaN leak for {bad}: {out!r}"
    out = _card_stat({"PTS": float("nan")}, "PTS")
    assert "nan" not in out.lower(), f"NaN leak in _card_stat: {out!r}"


def test_card_pct_scales_fractions():
    assert _card_pct({"PCT": 0.456}, "PCT") == "45.6%"
    assert _card_pct({"PCT": 45.6}, "PCT") == "45.6%"
    assert _card_pct({}, "PCT") == "—"
    assert _card_pct({"PCT": None}, "PCT") == "—"


def test_eval_tier_output_domain():
    for seed in range(40):
        r = rng(seed + 11000)
        tier = _eval_tier(r.randint(0, 82), r.uniform(0, 48), r.randint(1, 500),
                          r.randint(1, 500), r.choice([None, r.randint(1, 500)]))
        assert tier in ("superstar", "star", "starter", "role player")


def test_eval_tier_superstar_implies_star_thresholds():
    for seed in range(20):
        r = rng(seed + 12000)
        gp, pie, usage, rapm = r.randint(40, 82), r.randint(1, 10), r.randint(1, 500), r.randint(1, 25)
        assert _eval_tier(gp, 30, pie, usage, rapm) == "superstar"
