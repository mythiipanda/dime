import math
import random

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools.league.playoffs_sim import (
    _build_elo, _elo_expected, _elo_game_shift, _elo_mov_mult)
from backend.shared.tools.prediction import _simulate
from backend.shared.tools.sim import _series

finite = st.floats(allow_nan=False, allow_infinity=False)
elo_diffs = st.floats(min_value=-1500.0, max_value=1500.0, allow_nan=False)


class TestEloExpected:
    @given(elo_diffs)
    def test_unit_interval(self, diff):
        out = _elo_expected(diff)
        assert 0.0 < out < 1.0
        assert math.isfinite(out)

    @given(elo_diffs)
    def test_symmetry_sums_to_one(self, diff):
        assert _elo_expected(diff) + _elo_expected(-diff) == pytest.approx(1.0, abs=1e-9)

    @given(elo_diffs, elo_diffs)
    def test_monotone_in_diff(self, a, b):
        assume(abs(a - b) > 1e-9)
        lo, hi = min(a, b), max(a, b)
        assert _elo_expected(lo) < _elo_expected(hi)

    def test_zero_diff_is_half(self):
        assert _elo_expected(0.0) == 0.5


class TestEloMovMult:
    @given(st.floats(min_value=0.0, max_value=80.0, allow_nan=False), elo_diffs)
    def test_positive_finite(self, margin, diff):
        out = _elo_mov_mult(margin, diff)
        assert math.isfinite(out)
        assert out > 0

    @given(elo_diffs)
    def test_none_margin_is_identity(self, diff):
        assert _elo_mov_mult(None, diff) == 1.0

    @given(st.floats(min_value=1.0, max_value=80.0, allow_nan=False), elo_diffs)
    def test_bigger_margin_bigger_mult(self, margin, diff):
        assume(margin < 70)
        small = _elo_mov_mult(margin, diff)
        big = _elo_mov_mult(margin + 5, diff)
        assert big >= small


class TestEloGameShift:
    @given(st.floats(min_value=1000.0, max_value=2000.0, allow_nan=False),
           st.floats(min_value=1000.0, max_value=2000.0, allow_nan=False),
           st.booleans(), st.booleans(),
           st.one_of(st.none(), st.floats(min_value=1.0, max_value=60.0, allow_nan=False)))
    def test_shift_always_positive_finite(self, w, l, wh, lh, margin):
        out = _elo_game_shift(w, l, wh, lh, margin)
        assert math.isfinite(out)
        assert out > 0

    @given(st.floats(min_value=1300.0, max_value=1700.0, allow_nan=False),
           st.floats(min_value=1300.0, max_value=1700.0, allow_nan=False))
    def test_upset_shift_exceeds_expected_win_shift(self, base, delta):
        assume(delta > 1.0)
        favorite = base + delta
        underdog = base
        upset = _elo_game_shift(underdog, favorite, False, False, 10.0)
        expected_win = _elo_game_shift(favorite, underdog, False, False, 10.0)
        assert upset > expected_win


def _gamerow(game_id, team, wl, matchup, pm):
    return (team, game_id, "2024-01-01", matchup, wl, pm)


def _closed_league_rows(teams, n_games, rng):
    rows = []
    gid = 0
    for _ in range(n_games):
        a, b = rng.sample(teams, 2)
        gid += 1
        winner, loser = (a, b) if rng.random() < 0.5 else (b, a)
        margin = rng.randint(1, 20)
        rows.append(_gamerow(f"g{gid}", winner, "W", "vs.", margin))
        rows.append(_gamerow(f"g{gid}", loser, "L", "@", -margin))
    return rows


class TestBuildElo:
    @given(st.randoms())
    @settings(max_examples=30, deadline=None)
    def test_zero_sum_conservation_closed_league(self, rng_data):
        rng = random.Random(rng_data.randint(0, 2**31))
        teams = ["A", "B", "C", "D"]
        rows = _closed_league_rows(teams, 40, rng)
        elo, wins, losses, _ = _build_elo(rows)
        assert sum(elo.values()) == pytest.approx(1500.0 * len(elo), abs=1e-6)

    @given(st.randoms())
    @settings(max_examples=30, deadline=None)
    def test_deterministic(self, rng_data):
        seed = rng_data.randint(0, 2**31)
        rows = _closed_league_rows(["A", "B", "C"], 20, random.Random(seed))
        first = _build_elo(list(rows))
        second = _build_elo(list(rows))
        assert first[0] == second[0]

    @given(st.randoms())
    @settings(max_examples=30, deadline=None)
    def test_wins_losses_reconcile(self, rng_data):
        rng = random.Random(rng_data.randint(0, 2**31))
        rows = _closed_league_rows(["A", "B", "C", "D"], 30, rng)
        elo, wins, losses, _ = _build_elo(rows)
        assert sum(wins.values()) == sum(losses.values())
        for team in elo:
            assert math.isfinite(elo[team])

    def test_empty_rows_empty_elo(self):
        elo, wins, losses, mov = _build_elo([])
        assert elo == {} and wins == {} and losses == {}

    def test_tied_rows_skipped_no_crash(self):
        rows = [_gamerow("g1", "A", "W", "vs.", 5), _gamerow("g1", "B", "W", "@", -5)]
        elo, wins, losses, _ = _build_elo(rows)
        assert sum(wins.values()) == 0

    def test_odd_row_count_game_skipped(self):
        rows = [_gamerow("g1", "A", "W", "vs.", 5)]
        elo, wins, losses, _ = _build_elo(rows)
        assert elo == {}


class TestSimulate:
    @given(st.floats(min_value=90.0, max_value=130.0, allow_nan=False),
           st.floats(min_value=90.0, max_value=130.0, allow_nan=False),
           st.integers(min_value=200, max_value=2000),
           st.integers(min_value=0, max_value=2**31 - 1))
    @settings(max_examples=40, deadline=None)
    def test_probability_and_ci_bounded(self, hp, ap, n, seed):
        out = _simulate(hp, ap, n, seed)
        assert 0.0 <= out["p_home"] <= 1.0
        lo, hi = out["p_home_ci90"]
        assert 0.0 <= lo <= hi <= 1.0
        assert math.isfinite(out["home_mean"])
        assert math.isfinite(out["away_mean"])
        tlo, thi = out["total_ci90"]
        assert tlo <= thi
        mlo, mhi = out["margin_ci90"]
        assert mlo <= mhi

    @given(st.floats(min_value=90.0, max_value=130.0, allow_nan=False),
           st.floats(min_value=90.0, max_value=130.0, allow_nan=False))
    @settings(max_examples=20, deadline=None)
    def test_deterministic_under_fixed_seed(self, hp, ap):
        a = _simulate(hp, ap, 400, 42)
        b = _simulate(hp, ap, 400, 42)
        assert a == b

    @given(st.floats(min_value=95.0, max_value=115.0, allow_nan=False),
           st.integers(min_value=0, max_value=2**31 - 1))
    @settings(max_examples=20, deadline=None)
    def test_monotone_in_scoring_edge(self, base, seed):
        even = _simulate(base, base, 800, seed)["p_home"]
        stronger = _simulate(base + 8.0, base, 800, seed)["p_home"]
        weaker = _simulate(base, base + 8.0, 800, seed)["p_home"]
        assert stronger >= even - 0.001
        assert weaker <= even + 0.001


class TestSeries:
    @given(st.integers(min_value=0, max_value=2**31 - 1),
           st.floats(min_value=1400.0, max_value=1700.0, allow_nan=False),
           st.floats(min_value=1400.0, max_value=1700.0, allow_nan=False))
    @settings(max_examples=40, deadline=None)
    def test_winner_is_a_side_and_deterministic(self, seed, sa, sb):
        strength = {"A": sa, "B": sb}
        random.seed(seed)
        first = _series("A", "B", strength)
        random.seed(seed)
        second = _series("A", "B", strength)
        assert first in ("A", "B")
        assert first == second

    @given(st.integers(min_value=0, max_value=2**31 - 1))
    @settings(max_examples=30, deadline=None)
    def test_equal_strength_no_crash(self, seed):
        random.seed(seed)
        out = _series("A", "B", {"A": 1500.0, "B": 1500.0})
        assert out in ("A", "B")

    def test_extreme_strength_gap_favors_stronger(self):
        strength = {"A": 1700.0, "B": 1300.0}
        wins = 0
        for seed in range(60):
            random.seed(seed)
            if _series("A", "B", strength) == "A":
                wins += 1
        assert wins > 40, f"stronger team won only {wins}/60 series"
