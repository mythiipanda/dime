import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.sources.cba_article_vii import cba_cap_lines
from shared.tools.league.trade_legality import (
    _aggregation_used,
    _best_tpe_subset,
    _combo_tpe_fit,
    _owned_after_trade,
    _parse_moves,
    _pick_duplicate_error,
    _placement_fits,
    _snt_matching_amount,
)

TEAMS = ["BOS", "NYK", "LAL", "GSW", "MIA", "CHI", "DEN", "PHX"]
salary = st.integers(min_value=0, max_value=60_000_000)


@given(salaries=st.lists(salary, max_size=8),
       capacities=st.lists(salary, min_size=1, max_size=4),
       required=st.integers(min_value=0, max_value=15))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_placement_permutation_invariant(salaries, capacities, required):
    import random
    shuffled = list(salaries)
    random.Random(42).shuffle(shuffled)
    assert _placement_fits(salaries, capacities, required) == _placement_fits(
        shuffled, capacities, required)


@given(salaries=st.lists(salary, min_size=1, max_size=8),
       base_cap=st.integers(min_value=0, max_value=60_000_000))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_placement_capacity_monotonicity(salaries, base_cap):
    caps_small = [base_cap]
    caps_big = [base_cap + 1_000_000]
    if _placement_fits(salaries, caps_small, 0):
        assert _placement_fits(salaries, caps_big, 0)


@given(salaries=st.lists(salary, min_size=1, max_size=6),
       capacities=st.lists(salary, min_size=1, max_size=3),
       limit_lo=st.integers(min_value=0, max_value=50_000_000))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_placement_matching_limit_monotonicity(salaries, capacities, limit_lo):
    limit_hi = limit_lo + 5_000_000
    if _placement_fits(salaries, capacities, 0, matching_limit=limit_lo):
        assert _placement_fits(salaries, capacities, 0, matching_limit=limit_hi)


@given(salaries=st.lists(st.integers(min_value=1, max_value=60_000_000),
                         min_size=1, max_size=8),
       capacities=st.lists(salary, min_size=1, max_size=4))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_placement_overflow_impossible(salaries, capacities):
    total = sum(salaries)
    cap_total = sum(max(0, c) for c in capacities)
    if total > cap_total:
        assert not _placement_fits(salaries, capacities, 0)


@given(incoming=st.lists(salary, min_size=1, max_size=6),
       base=st.integers(min_value=0, max_value=40_000_000),
       capacities=st.lists(st.integers(min_value=1, max_value=20_000_000),
                           min_size=1, max_size=4))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_tpe_subset_soundness(incoming, base, capacities):
    result = _best_tpe_subset(incoming, [base], capacities)
    if result is not None:
        assert _combo_tpe_fit(incoming, [base], capacities, result)
        assert all(0 <= index < len(capacities) for index in result)
        assert len(set(result)) == len(result)


@given(incoming=st.lists(salary, min_size=1, max_size=5),
       base=st.integers(min_value=0, max_value=40_000_000),
       capacities=st.lists(st.integers(min_value=1, max_value=20_000_000),
                           min_size=1, max_size=3))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_tpe_subset_completeness(incoming, base, capacities):
    from itertools import combinations
    result = _best_tpe_subset(incoming, [base], capacities)
    any_fit = any(
        _combo_tpe_fit(incoming, [base], capacities, combo)
        for size in range(1, len(capacities) + 1)
        for combo in combinations(range(len(capacities)), size))
    if any_fit:
        assert result is not None
    if not _combo_tpe_fit(incoming, [base], capacities, ()) and not any_fit:
        assert result is None


def _snt_side(pay_before):
    return {"pay_before": pay_before}


@given(prior=st.integers(min_value=1_000_000, max_value=50_000_000),
       new=st.integers(min_value=1_000_000, max_value=60_000_000),
       pay=st.integers(min_value=50_000_000, max_value=250_000_000))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_byc_output_domain_and_bounds(prior, new, pay):
    lines = {"cap": cba_cap_lines("2026-27")["cap"]}
    snt = {"player": "A Player", "new_salary": new}
    amount, note = _snt_matching_amount("A Player", prior, _snt_side(pay), snt, lines)
    bird_type_raise = new * 5 > prior * 6
    payroll_at_signing = pay - prior + new
    byc_applies = bird_type_raise and payroll_at_signing > lines["cap"]
    if byc_applies:
        assert amount == max(prior, new // 2)
        assert note is not None
    else:
        assert amount == new
        assert note is None
    assert 0 < amount


@given(prior=st.integers(min_value=10_000_000, max_value=30_000_000))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_byc_boundary_twenty_percent_raise(prior):
    lines = {"cap": 100_000_000}
    side = _snt_side(200_000_000)
    exact = int(prior * 6 // 5)
    for new in (exact - 1, exact, exact + 1):
        snt = {"player": "A Player", "new_salary": new}
        amount, _note = _snt_matching_amount("A Player", prior, side, snt, lines)
        is_raise = new * 5 > prior * 6
        if is_raise:
            assert amount == max(prior, new // 2)
        else:
            assert amount == new


def _move(src, dst, players=None, picks=None):
    return {"from": src, "to": dst, "players": players or [], "picks": picks or []}


@given(year=st.integers(min_value=2025, max_value=2033),
       extra_years=st.lists(st.integers(min_value=2025, max_value=2033), max_size=4))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_pick_duplicate_error_iff_year_repeated(year, extra_years):
    years = [year] + extra_years + [year]
    moves = [_move("BOS", "NYK", picks=[{"year": y, "round": 1, "swap": False, "protection": ""}])
             for y in years]
    assert _pick_duplicate_error(moves) is not None
    unique = sorted(set(years))
    moves_ok = [_move("BOS", "NYK", picks=[{"year": y, "round": 1, "swap": False, "protection": ""}])
                for y in unique]
    assert _pick_duplicate_error(moves_ok) is None


@given(years=st.lists(st.integers(min_value=2026, max_value=2032), min_size=1, max_size=5, unique=True),
       swap=st.booleans())
@settings(max_examples=300, deadline=None, derandomize=True)
def test_owned_after_swap_never_changes_inventory(years, swap):
    season_start = 2025
    owned_before = set(years)
    pick_year = years[0]
    moves = [_move("BOS", "NYK", picks=[{"year": pick_year, "round": 1, "swap": True, "protection": ""}])]
    held = {"BOS": set(owned_before), "NYK": set()}
    after_bos = _owned_after_trade("BOS", moves, held, season_start)
    after_nyk = _owned_after_trade("NYK", moves, held, season_start)
    assert pick_year in after_bos or pick_year not in owned_before
    if pick_year in owned_before:
        assert after_bos == owned_before
    assert pick_year not in after_nyk


@given(out_year=st.integers(min_value=2026, max_value=2031),
       in_year=st.integers(min_value=2026, max_value=2031))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_owned_after_trade_conservation_grain(out_year, in_year):
    season_start = 2025
    held = {"BOS": {out_year}, "NYK": {in_year}}
    moves = [_move("BOS", "NYK", picks=[{"year": out_year, "round": 1, "swap": False, "protection": ""}]),
             _move("NYK", "BOS", picks=[{"year": in_year, "round": 1, "swap": False, "protection": ""}])]
    bos = _owned_after_trade("BOS", moves, held, season_start)
    nyk = _owned_after_trade("NYK", moves, held, season_start)
    assert in_year in bos
    assert out_year in nyk
    total_before = sum(len(v) for v in held.values())
    total_after = len(bos) + len(nyk)
    if out_year != in_year:
        assert total_after == total_before


@given(n_teams=st.integers(min_value=2, max_value=4),
       seed=st.integers(min_value=0, max_value=10_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_parse_moves_never_crashes_multiteam(n_teams, seed):
    import random
    rng = random.Random(seed)
    teams = rng.sample(TEAMS, n_teams)
    rows = []
    for index in range(len(teams) - 1):
        rows.append({"from": teams[index], "to": teams[index + 1],
                     "players": [f"Player {rng.randint(0, 99)}"],
                     "picks": [{"year": rng.randint(2026, 2032), "round": rng.choice([1, 2])}]})
    moves, err = _parse_moves(rows)
    assert err is None
    assert len(moves) == len(rows)
    for move, row in zip(moves, rows):
        assert move["from"] != move["to"]


def test_parse_moves_rejects_same_team_leg():
    moves, err = _parse_moves([{"from": "BOS", "to": "BOS", "players": ["X"]}])
    assert moves == []
    assert "same team" in err


@given(incoming=st.integers(min_value=1, max_value=50_000_000),
       rows_present=st.booleans(),
       mechanism=st.sampled_from(["expanded", "transition", "cap_room", "none"]))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_aggregation_never_when_other_mechanism(incoming, rows_present, mechanism):
    rows = [{"salary": 5_000_000}] if rows_present else []
    result = _aggregation_used(
        incoming, [5_000_000], outgoing_count=2,
        expanded_matching=(mechanism == "expanded"),
        transition_tpe=(mechanism == "transition"),
        cap_room_used=(mechanism == "cap_room"),
        rows=rows, cushion=100_000)
    if mechanism != "none":
        assert result is False
