import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.cap_rules import TPE_CUSHION, cba_restrictions, matching_election
from shared.tools.league.draft_capital import _audit

salaries = st.integers(0, 80_000_000)


@given(incoming=salaries, outgoing=salaries, cap_room=st.integers(0, 60_000_000))
@settings(max_examples=500)
def test_election_never_crashes_and_names_known_structure(incoming, outgoing, cap_room):
    e = matching_election(incoming, outgoing, cap_room)
    assert e["matching_mechanisms"]
    assert e["matching_structure"]
    assert isinstance(e["expanded_required"], bool)
    known = {"no_salary_matching", "expanded", "cap_room", "standard_simultaneous",
             "aggregated_standard", "transition_tpe", "declared_tpe", "no_available_structure"}
    assert set(e["matching_mechanisms"]) <= known


@given(incoming=st.integers(1, 80_000_000), outgoing=st.integers(1, 80_000_000),
       cap_room=st.integers(0, 60_000_000))
@settings(max_examples=500)
def test_election_cap_room_only_when_surplus_fits(incoming, outgoing, cap_room):
    e = matching_election(incoming, outgoing, cap_room)
    base = e["matching_mechanisms"][0]
    if base == "cap_room":
        assert cap_room > 0
        assert incoming <= outgoing + cap_room + TPE_CUSHION
    if cap_room > 0 and incoming <= outgoing + cap_room + TPE_CUSHION and incoming <= outgoing + TPE_CUSHION:
        assert base == "cap_room"


@given(incoming=st.integers(1, 80_000_000), outgoing=st.integers(1, 80_000_000))
@settings(max_examples=400)
def test_election_standard_band_iff_within_cushion_no_room(incoming, outgoing):
    e = matching_election(incoming, outgoing, 0)
    base = e["matching_mechanisms"][0]
    within = incoming <= outgoing + TPE_CUSHION
    if within:
        assert base in ("standard_simultaneous", "aggregated_standard")
    else:
        assert base in ("expanded", "no_available_structure")


@given(incoming=st.integers(1, 80_000_000), outgoing=st.integers(1, 80_000_000))
@settings(max_examples=400)
def test_election_expanded_required_matches_structure(incoming, outgoing):
    e = matching_election(incoming, outgoing, 0, expanded_matching=True)
    assert e["matching_mechanisms"][0] == "expanded"
    assert e["expanded_required"] is True


@given(incoming=salaries, outgoing=salaries, count=st.integers(1, 5))
@settings(max_examples=400)
def test_election_aggregation_implies_second_apron_note(incoming, outgoing, count):
    e = matching_election(incoming, outgoing, 0, outgoing_count=count)
    base = e["matching_mechanisms"][0]
    if base == "aggregated_standard":
        assert count > 1
        assert "second-apron" in e["matching_note"]
    if base == "standard_simultaneous":
        assert count == 1


@given(incoming=st.integers(1, 80_000_000))
@settings(max_examples=200)
def test_election_zero_outgoing_never_standard(incoming):
    e = matching_election(incoming, 0, 0)
    assert e["matching_mechanisms"][0] not in ("standard_simultaneous", "aggregated_standard")


@given(incoming=st.integers(0, 0))
@settings(max_examples=10)
def test_election_no_incoming_no_matching(incoming):
    e = matching_election(incoming, 10_000_000, 0)
    assert e["matching_mechanisms"][0] == "no_salary_matching"


def state_strategy(over1, over2):
    return {"over_apron1": over1, "over_apron2": over2, "over_tax": False, "cap_room": 0}


@given(over1=st.booleans(), over2=st.booleans())
@settings(max_examples=100)
def test_cba_restrictions_second_apron_is_superset(over1, over2):
    assume(over2 or not over2)
    if over2:
        rules = cba_restrictions(state_strategy(True, True), "2026-27")
        texts = [r["rule"] for r in rules]
        assert any("100% of outgoing" in t for t in texts)
        assert any("aggregate" in t for t in texts)
        assert any("frozen" in t for t in texts)
        assert all(r["status"] == "active" for r in rules)


def test_cba_restrictions_under_apron_only_triggers():
    rules = cba_restrictions(state_strategy(False, False), "2026-27")
    assert rules
    assert all(r["status"] == "trigger" for r in rules)


@given(year=st.integers(2024, 2032))
@settings(max_examples=50)
def test_cba_restrictions_frozen_pick_year_after_season(year):
    rules = cba_restrictions(state_strategy(True, True), f"{year}-{str(year + 1)[2:]}")
    frozen = [r for r in rules if "frozen" in r["rule"]]
    assert frozen
    pick_year = int(frozen[0]["rule"].split(" ")[0])
    assert pick_year > year


def pick_row_strategy(years):
    return st.fixed_dictionaries({
        "draft_year": st.sampled_from(years),
        "round": st.integers(1, 2),
        "direction": st.sampled_from(["kept", "incoming", "outgoing", "swap risk", "forfeited"]),
        "protection": st.booleans(),
        "est_value_m": st.one_of(st.none(), st.floats(0.5, 60.0, allow_nan=False)),
    })


YEARS = [2026, 2027, 2028, 2029, 2030]


@given(rows=st.lists(pick_row_strategy(YEARS), max_size=60))
@settings(max_examples=300)
def test_stepien_partition_years(rows):
    out = _audit(rows, YEARS)
    inv = out["inventory"]
    assert len(inv) == len(YEARS)
    bare = set(out["stepien"]["years_lacking_first"])
    tradeable = set(out["stepien"]["tradeable_firsts"])
    assert bare.isdisjoint(tradeable)
    assert bare | tradeable == set(YEARS)


@given(rows=st.lists(pick_row_strategy(YEARS), max_size=60))
@settings(max_examples=300)
def test_stepien_consecutive_bare_exact(rows):
    out = _audit(rows, YEARS)
    bare = sorted(out["stepien"]["years_lacking_first"])
    consecutive = any(b - a == 1 for a, b in zip(bare, bare[1:]))
    assert out["stepien"]["consecutive_bare_years"] == consecutive


@given(rows=st.lists(pick_row_strategy(YEARS), max_size=60))
@settings(max_examples=300)
def test_stepien_counts_nonnegative_and_net_consistent(rows):
    out = _audit(rows, YEARS)
    net = 0
    for i in out["inventory"]:
        for k in ("kept", "incoming", "outgoing", "swap_risk", "forfeited"):
            assert i[k] >= 0
        net += i["kept"] + i["incoming"] - i["outgoing"] - i["forfeited"]
    assert out["net_picks"] == net


@given(rows=st.lists(pick_row_strategy(YEARS), min_size=1, max_size=60))
@settings(max_examples=300)
def test_stepien_first_available_iff_first_round_present(rows):
    out = _audit(rows, YEARS)
    for i in out["inventory"]:
        yr_rows = [r for r in rows if r["draft_year"] == i["draft_year"] and r["round"] == 1]
        expect = any(r["direction"] in {"kept", "incoming", "swap risk"} for r in yr_rows)
        assert i["first_available"] == expect


def test_stepien_empty_rows():
    out = _audit([], YEARS)
    assert out["stepien"]["years_lacking_first"] == YEARS
    assert out["stepien"]["consecutive_bare_years"] is True
    assert out["net_picks"] == 0
