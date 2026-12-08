from itertools import combinations

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.league.trade_election import (
    TPE_ELECTION_KEY_FIELDS,
    TPE_ELECTION_POLICY_VERSION,
    TPE_PRIOR_YEAR_CAUSE_WEIGHT,
    TPE_SNT_CAUSE_WEIGHT,
    _tpe_election_key,
)
from shared.tools.league.trade_legality import (
    _best_tpe_subset,
    _placement_fits,
)

APRON1 = 200_000_000
APRON2 = 210_000_000
LINES = {"apron1": APRON1, "apron2": APRON2}


def _row(amount, kind="ordinary", status="current_year", origin_year=2026):
    return {"amount": amount, "kind": kind,
            "status": status, "origin_year": origin_year}


def _elect(rows, incoming, payroll_after, base=None):
    capacities = [int(item["amount"]) + 250_000 for item in rows]
    return _best_tpe_subset(incoming, list(base or [0]), capacities,
                            list(rows), payroll_after, LINES)


def test_policy_version_and_field_order_pinned():
    assert TPE_ELECTION_POLICY_VERSION == "v1"
    assert TPE_ELECTION_KEY_FIELDS == (
        "violation_cost",
        "hard_cap_cost",
        "subset_size",
        "total_amount",
        "identity",
        "combo",
    )
    probe = _tpe_election_key([_row(1_000_000)], 0, LINES)
    assert len(probe) == len(TPE_ELECTION_KEY_FIELDS) - 1


def test_cause_weights_paired_prior_strictly_above_snt():
    assert TPE_PRIOR_YEAR_CAUSE_WEIGHT == 2
    assert TPE_SNT_CAUSE_WEIGHT == 1
    assert TPE_PRIOR_YEAR_CAUSE_WEIGHT > TPE_SNT_CAUSE_WEIGHT


def test_key_exact_tuple_below_aprons_no_violations():
    row = _row(8_000_000, status="prior_year", origin_year=2025)
    key = _tpe_election_key([row], APRON1 - 1, LINES)
    assert key == (0, 2, 1, 8_000_000,
                   [(8_000_000, "ordinary", "prior_year", 2025)])


def test_key_exact_tuple_prior_violates_only_above_first_apron():
    row = _row(8_000_000, status="prior_year", origin_year=2025)
    below = _tpe_election_key([row], APRON1, LINES)
    above = _tpe_election_key([row], APRON1 + 1, LINES)
    assert below[0] == 0
    assert above[0] == 2
    assert below[1] == above[1] == 2
    over_apron2 = _tpe_election_key([row], APRON2 + 1, LINES)
    assert over_apron2[0] == 2


def test_key_exact_tuple_snt_violates_only_above_second_apron():
    row = _row(8_000_000, kind="sign_and_trade")
    below = _tpe_election_key([row], APRON2, LINES)
    above = _tpe_election_key([row], APRON2 + 1, LINES)
    assert below[0] == 0
    assert above[0] == 1
    assert below[1] == above[1] == 1
    between = _tpe_election_key([row], APRON1 + 1, LINES)
    assert between[0] == 0


def test_key_exact_tuple_mixed_causes_add():
    rows = [_row(4_000_000, status="prior_year", origin_year=2025),
            _row(3_000_000, kind="sign_and_trade")]
    key = _tpe_election_key(rows, APRON2 + 1, LINES)
    assert key[0] == 3
    assert key[1] == 3
    assert key[2] == 2
    assert key[3] == 7_000_000
    assert key[4] == sorted([(4_000_000, "ordinary", "prior_year", 2025),
                             (3_000_000, "sign_and_trade",
                              "current_year", 2026)])


def test_key_identity_sorted_independent_of_input_order():
    first = _row(4_000_000, origin_year=2024)
    second = _row(3_000_000, origin_year=2026)
    forward = _tpe_election_key([first, second], 0, LINES)
    backward = _tpe_election_key([second, first], 0, LINES)
    assert forward == backward
    assert forward[4][0] == (3_000_000, "ordinary", "current_year", 2026)


def test_total_amount_orders_before_identity():
    pair_x = [_row(5_000_000, origin_year=2026),
              _row(5_000_000, origin_year=2026)]
    pair_y = [_row(4_000_000, origin_year=2025),
              _row(7_000_000, origin_year=2025)]
    key_x = _tpe_election_key(pair_x, 0, LINES)
    key_y = _tpe_election_key(pair_y, 0, LINES)
    assert key_x[4] > key_y[4]
    assert key_x < key_y


def test_subset_size_orders_before_total_amount():
    one_big = _tpe_election_key([_row(5_000_000)], 0, LINES)
    two_small = _tpe_election_key([_row(1_000_000), _row(1_000_000)], 0, LINES)
    assert one_big[3] > two_small[3]
    assert one_big < two_small


def test_violation_cost_orders_before_hard_cap_cost():
    low_violation_high_cap = (0, 3, 1, 1, [])
    high_violation_low_cap = (1, 0, 1, 1, [])
    assert low_violation_high_cap < high_violation_low_cap
    rows_snt = [_row(8_000_000, kind="sign_and_trade")]
    rows_plain = [_row(8_000_000)]
    key_snt = _tpe_election_key(rows_snt, APRON2 + 1, LINES)
    key_plain = _tpe_election_key(rows_plain, APRON2 + 1, LINES)
    assert key_snt[0] == 1 and key_snt[1] == 1
    assert key_plain[0] == 0 and key_plain[1] == 0
    assert key_plain < key_snt


def test_hard_cap_cause_prefers_snt_over_prior_below_aprons():
    prior = _row(8_000_000, status="prior_year", origin_year=2025)
    snt = _row(8_000_000, kind="sign_and_trade")
    for rows in ([prior, snt], [snt, prior]):
        elected = _elect(rows, [1_000_000], APRON1 - 1)
        assert elected is not None
        assert len(elected) == 1
        assert rows[elected[0]]["kind"] == "sign_and_trade"


def test_hard_cap_cause_prefers_ordinary_over_either_cause_below_aprons():
    prior = _row(8_000_000, status="prior_year", origin_year=2025)
    ordinary = _row(8_000_000)
    elected = _elect([prior, ordinary], [1_000_000], APRON1 - 1)
    assert elected == (1,)


def test_violation_avoidance_prefers_current_over_prior_over_first_apron():
    prior = _row(8_000_000, status="prior_year", origin_year=2025)
    current = _row(8_000_000)
    elected = _elect([prior, current], [1_000_000], APRON1 + 1)
    assert elected == (1,)


def test_violation_avoidance_prefers_ordinary_over_snt_over_second_apron():
    snt = _row(8_000_000, kind="sign_and_trade")
    ordinary = _row(8_000_000)
    elected = _elect([snt, ordinary], [1_000_000], APRON2 + 1)
    assert elected == (1,)


def test_single_smaller_subset_beats_larger_total_pair():
    big = _row(5_000_000)
    small_a = _row(1_000_000, origin_year=2024)
    small_b = _row(1_000_000, origin_year=2025)
    rows = [big, small_a, small_b]
    elected = _elect(rows, [1_000_000, 1_000_000], 0)
    assert elected == (0,)


def test_identical_rows_elect_lowest_index_combo():
    rows = [_row(8_000_000), _row(8_000_000)]
    elected = _elect(rows, [1_000_000], 0)
    assert elected == (0,)


def test_empty_subset_when_base_alone_fits():
    rows = [_row(8_000_000)]
    elected = _best_tpe_subset([1_000_000], [50_000_000],
                               [8_250_000], rows, 0, LINES)
    assert elected == ()


def test_none_when_nothing_fits():
    rows = [_row(1_000_000)]
    elected = _best_tpe_subset([40_000_000], [0], [1_250_000], rows, 0, LINES)
    assert elected is None


def _oracle_key(rows, payroll_after, lines):
    prior = any(item["status"] == "prior_year" for item in rows)
    snt = any(item["kind"] == "sign_and_trade" for item in rows)
    violation_cost = ((2 if prior and payroll_after > lines["apron1"] else 0)
                      + (1 if snt and payroll_after > lines["apron2"] else 0))
    hard_cap_cost = (2 if prior else 0) + (1 if snt else 0)
    identity = sorted((int(item["amount"]), str(item["kind"]),
                       str(item["status"]), int(item["origin_year"]))
                      for item in rows)
    return (violation_cost, hard_cap_cost, len(rows),
            sum(int(item["amount"]) for item in rows), identity)


def _oracle_combo_fit(incoming, base_capacities, capacities, combo):
    bins = list(base_capacities) + [capacities[index] for index in combo]
    required = sum(1 << (len(base_capacities) + position)
                   for position in range(len(combo)))
    return _placement_fits(incoming, bins, required)


def _oracle_best_subset(incoming, base_capacities, capacities, rows,
                        payroll_after, lines):
    if _placement_fits(incoming, base_capacities, 0):
        return ()
    scored = []
    for size in range(1, len(capacities) + 1):
        for combo in combinations(range(len(capacities)), size):
            if not _oracle_combo_fit(incoming, base_capacities,
                                     capacities, combo):
                continue
            key = _oracle_key([rows[index] for index in combo],
                              payroll_after, lines)
            scored.append((key, combo))
    if not scored:
        return None
    winner = scored[0]
    for candidate in scored[1:]:
        if candidate < winner:
            winner = candidate
    return winner[1]


_row_strategy = st.builds(
    _row,
    amount=st.integers(min_value=500_000, max_value=20_000_000),
    kind=st.sampled_from(["ordinary", "sign_and_trade"]),
    status=st.sampled_from(["current_year", "prior_year"]),
    origin_year=st.integers(min_value=2023, max_value=2026),
)


@given(
    rows=st.lists(_row_strategy, min_size=1, max_size=4),
    incoming=st.lists(st.integers(min_value=500_000, max_value=15_000_000),
                      min_size=1, max_size=4),
    base=st.integers(min_value=0, max_value=30_000_000),
    payroll_after=st.integers(min_value=150_000_000, max_value=240_000_000),
    cushion=st.integers(min_value=0, max_value=2_000_000),
)
@settings(max_examples=400, deadline=None, derandomize=True)
def test_oracle_enumeration_matches_lexicographic_election(
        rows, incoming, base, payroll_after, cushion):
    capacities = [int(item["amount"]) + cushion for item in rows]
    result = _best_tpe_subset(incoming, [base], capacities,
                              list(rows), payroll_after, LINES)
    expected = _oracle_best_subset(incoming, [base], capacities,
                                   rows, payroll_after, LINES)
    assert result == expected


@given(
    rows=st.lists(_row_strategy, min_size=2, max_size=4),
    incoming=st.lists(st.integers(min_value=500_000, max_value=15_000_000),
                      min_size=1, max_size=3),
    payroll_after=st.integers(min_value=150_000_000, max_value=240_000_000),
    permutation=st.permutations(range(4)),
)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_election_outcome_invariant_under_input_permutation(
        rows, incoming, payroll_after, permutation):
    permutation = sorted(range(len(rows)), key=lambda index: permutation[index])
    capacities = [int(item["amount"]) + 250_000 for item in rows]
    base_result = _best_tpe_subset(incoming, [0], capacities,
                                   list(rows), payroll_after, LINES)
    perm_rows = [rows[index] for index in permutation]
    perm_caps = [capacities[index] for index in permutation]
    perm_result = _best_tpe_subset(incoming, [0], perm_caps,
                                   list(perm_rows), payroll_after, LINES)
    if base_result is None:
        assert perm_result is None
        return
    assert perm_result is not None
    base_elected = sorted((int(rows[index]["amount"]), str(rows[index]["kind"]),
                           str(rows[index]["status"]),
                           int(rows[index]["origin_year"]))
                          for index in base_result)
    perm_elected = sorted((int(perm_rows[index]["amount"]),
                           str(perm_rows[index]["kind"]),
                           str(perm_rows[index]["status"]),
                           int(perm_rows[index]["origin_year"]))
                          for index in perm_result)
    assert base_elected == perm_elected


def test_distinct_winners_for_differing_hard_cap_cause_pairs():
    prior = _row(8_000_000, status="prior_year", origin_year=2025)
    snt = _row(8_000_000, kind="sign_and_trade")
    plain = _row(8_000_000)
    rows = [prior, snt, plain]
    for payroll in (APRON1 - 1, APRON1 + 1, APRON2 + 1):
        elected = _elect(rows, [1_000_000], payroll)
        assert elected == (2,)
    pair_rows = [prior, snt]
    for payroll in (APRON1 - 1, APRON1 + 1, APRON2 + 1):
        elected = _elect(pair_rows, [1_000_000], payroll)
        assert elected == (1,)
