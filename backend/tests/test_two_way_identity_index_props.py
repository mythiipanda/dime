import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hypothesis import given, settings
from hypothesis import strategies as st

from shared.tools.league.cba_two_way import (
    _indexed_identity_match,
    _transaction_identity_index,
    _transaction_identity_matches,
)

_names = st.sampled_from(["Jalen Smith", "jalen smith", "A. Johnson", "Boško Brr",
                          "PJ-Dohey", "", "X"])
_ids = st.one_of(st.none(), st.integers(min_value=1, max_value=400))


@st.composite
def txn_rows(draw):
    return [{"player": draw(_names), "player_id": draw(_ids)}
            for _ in range(draw(st.integers(min_value=0, max_value=30)))]


@given(rows=txn_rows(), qname=_names, qid=_ids)
@settings(max_examples=400)
def test_indexed_match_equals_brute_force(rows, qname, qid):
    brute = any(_transaction_identity_matches(row, qname, qid) for row in rows)
    by_id, by_name = _transaction_identity_index(rows)
    indexed = _indexed_identity_match(by_id, by_name, qname, qid)
    assert brute == indexed


@given(rows=txn_rows(), qname=_names, qid=_ids)
@settings(max_examples=200)
def test_indexed_match_matches_naive_scan_with_duplicates(rows, qname, qid):
    doubled = rows + rows
    brute = any(_transaction_identity_matches(row, qname, qid) for row in doubled)
    by_id, by_name = _transaction_identity_index(doubled)
    assert brute == _indexed_identity_match(by_id, by_name, qname, qid)


def test_index_empty_rows_never_matches():
    by_id, by_name = _transaction_identity_index([])
    assert not _indexed_identity_match(by_id, by_name, "Jalen Smith", 42)


def test_both_ids_present_name_mismatch_no_match():
    rows = [{"player": "Jalen Smith", "player_id": 99}]
    by_id, by_name = _transaction_identity_index(rows)
    assert not _indexed_identity_match(by_id, by_name, "Jalen Smith", 42)
    assert _indexed_identity_match(by_id, by_name, "Other Name", 99)


def test_row_without_id_matches_by_name_even_with_query_id():
    rows = [{"player": "Jalen Smith", "player_id": None}]
    by_id, by_name = _transaction_identity_index(rows)
    assert _indexed_identity_match(by_id, by_name, "jalen smith", 42)
