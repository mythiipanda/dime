from itertools import product

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.league.trade_contracts import (
    find_placement_witness,
    validate_placement_witness,
)
from shared.tools.league.trade_legality import _placement_fits


def brute_force_assignment(salaries, capacities, required_bins,
                           matching_limit=None):
    ordered = sorted((int(s or 0) for s in salaries), reverse=True)
    bins = [int(c or 0) for c in capacities]
    if matching_limit is not None and bins:
        bins[0] = min(bins[0], int(matching_limit))
    positive = [s for s in ordered if s > 0]
    if not positive:
        return [] if required_bins == 0 else None
    if not bins:
        return None
    for combo in product(range(len(bins)), repeat=len(positive)):
        totals = [0] * len(bins)
        used = 0
        for salary, position in zip(positive, combo):
            totals[position] += salary
            used |= 1 << position
        if all(totals[p] <= bins[p] for p in range(len(bins))):
            if (used & required_bins) == required_bins:
                assignment = []
                cursor = 0
                for salary in ordered:
                    if salary > 0:
                        assignment.append(combo[cursor])
                        cursor += 1
                    else:
                        assignment.append(-1)
                return assignment
    return None


small_salaries = st.lists(st.integers(min_value=0, max_value=20_000_000),
                          min_size=1, max_size=4)
small_bins = st.lists(st.integers(min_value=0, max_value=30_000_000),
                      min_size=1, max_size=4)


@given(salaries=small_salaries, capacities=small_bins,
       required_bits=st.integers(min_value=0, max_value=15),
       matching_limit=st.one_of(st.none(),
                                st.integers(min_value=1, max_value=30_000_000)))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_solver_verdict_matches_independent_brute_force(
        salaries, capacities, required_bits, matching_limit):
    required_bins = required_bits << 1
    solver = _placement_fits(salaries, capacities, required_bins, matching_limit)
    brute = brute_force_assignment(salaries, capacities, required_bins,
                                   matching_limit)
    assert solver == (brute is not None)


@given(salaries=small_salaries, capacities=small_bins,
       required_bits=st.integers(min_value=0, max_value=15),
       matching_limit=st.one_of(st.none(),
                                st.integers(min_value=1, max_value=30_000_000)))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_found_witness_passes_validation_and_matches_solver(
        salaries, capacities, required_bits, matching_limit):
    required_bins = required_bits << 1
    solver = _placement_fits(salaries, capacities, required_bins, matching_limit)
    witness = find_placement_witness(salaries, capacities, required_bins,
                                     matching_limit)
    assert solver == (witness is not None)
    if witness is not None:
        assert validate_placement_witness(
            salaries, capacities, required_bins, witness, matching_limit) == []


def test_adversarial_witness_overfilled_bin_fails():
    salaries = [10_000_000]
    capacities = [5_000_000, 20_000_000]
    assert validate_placement_witness(salaries, capacities, 0, [0])
    assert validate_placement_witness(salaries, capacities, 0, [1]) == []


def test_adversarial_witness_missing_required_bin_fails():
    salaries = [10_000_000]
    capacities = [20_000_000, 20_000_000]
    required = 1 << 1
    violations = validate_placement_witness(salaries, capacities, required, [0])
    assert violations
    assert validate_placement_witness(salaries, capacities, required, [1]) == []


def test_adversarial_witness_unassigned_salary_fails():
    salaries = [10_000_000, 4_000_000]
    capacities = [30_000_000]
    violations = validate_placement_witness(salaries, capacities, 0, [0, -1])
    assert violations


def test_adversarial_witness_invalid_bin_index_fails():
    salaries = [10_000_000]
    capacities = [30_000_000]
    assert validate_placement_witness(salaries, capacities, 0, [5])
    assert validate_placement_witness(salaries, capacities, 0, [-2])


def test_adversarial_witness_length_mismatch_fails():
    assert validate_placement_witness([1_000_000], [2_000_000], 0, [])
    assert validate_placement_witness([1_000_000], [2_000_000], 0, [0, 0])


def test_adversarial_witness_matching_limit_enforced():
    salaries = [10_000_000]
    capacities = [30_000_000]
    assert validate_placement_witness(salaries, capacities, 0, [0], 9_000_000)
    assert validate_placement_witness(salaries, capacities, 0, [0], 10_000_000) == []


def test_mutation_of_valid_witness_is_caught():
    salaries = [8_000_000, 6_000_000]
    capacities = [8_000_000, 6_000_000]
    witness = find_placement_witness(salaries, capacities, 0)
    assert witness is not None
    assert validate_placement_witness(salaries, capacities, 0, witness) == []
    swapped = [witness[1], witness[0]]
    assert validate_placement_witness(salaries, capacities, 0, swapped)


def test_non_positive_salary_must_be_unassigned():
    salaries = [5_000_000, 0]
    capacities = [6_000_000]
    assert validate_placement_witness(salaries, capacities, 0, [0, -1]) == []
    assert validate_placement_witness(salaries, capacities, 0, [0, 0])
