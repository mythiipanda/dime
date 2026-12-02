import sys
from pathlib import Path

from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw

EX = dict(max_examples=40, deadline=None, derandomize=True)
TABLES = ["silver_injury_entries", "silver_injuries", "silver_leaders_fg_pct",
          "silver_leaders_ft_pct", "silver_hist_boxscores", "ordinary_table"]


@given(table=st.sampled_from(TABLES),
       before=st.integers(min_value=1, max_value=1000),
       after=st.integers(min_value=0, max_value=1200))
@settings(**EX)
def test_tolerance_gate_matches_shrink_fraction_truth(table, before, after):
    ok, problems = rw.check_counts({table: before}, {table: after}, False)
    tolerance = rw.SHRINK_TOLERANCE.get(table)
    if after >= before:
        expected = True
    elif tolerance is None:
        expected = False
    else:
        expected = (before - after) / before <= tolerance
    assert ok == expected
    assert bool(problems) == (not expected)


@given(table=st.sampled_from(TABLES),
       before=st.integers(min_value=2, max_value=1000),
       after=st.integers(min_value=0, max_value=1200),
       data=st.data())
@settings(**EX)
def test_documented_repair_baseline_is_exact(table, before, after, data):
    documented = data.draw(st.integers(min_value=1, max_value=before - 1))
    ok, problems = rw.check_counts(
        {table: before}, {table: after}, False,
        intentional={table: documented})
    expected = after >= before - documented
    assert ok == expected
    assert bool(problems) == (not expected)
    if not expected:
        assert "beyond the" in problems[0]


@given(before=st.integers(min_value=2, max_value=100).map(lambda n: n * 10),
       delta=st.integers(min_value=-2, max_value=2))
@settings(**EX)
def test_injury_entries_ten_percent_boundary_is_exact(before, delta):
    removed = max(0, min(before, before // 10 + delta))
    after = before - removed
    ok, problems = rw.check_counts(
        {"silver_injury_entries": before},
        {"silver_injury_entries": after}, False)
    expected = removed / before <= 0.10
    assert ok == expected
    assert bool(problems) == (not expected)


@given(before=st.integers(min_value=1, max_value=1000),
       documented=st.integers(min_value=0, max_value=1000))
@settings(max_examples=25, deadline=None, derandomize=True)
def test_documented_repair_never_excuses_a_dropped_table(before, documented):
    table = "silver_injury_entries"
    ok, problems = rw.check_counts(
        {table: before}, {}, False, intentional={table: documented})
    assert not ok
    assert problems == [f"table dropped: {table}"]


@st.composite
def count_scenarios(draw):
    tables = draw(st.lists(st.sampled_from(TABLES), min_size=1, max_size=5,
                           unique=True))
    entries = []
    for table in tables:
        before = draw(st.integers(min_value=1, max_value=1000))
        after = draw(st.integers(min_value=0, max_value=1100))
        documented = draw(st.integers(min_value=0, max_value=max(1, before - 1)))
        entries.append((table, before, after, documented))
    return entries


@given(data=st.data())
@settings(max_examples=30, deadline=None, derandomize=True)
def test_shrink_gate_is_input_order_invariant(data):
    entries = data.draw(count_scenarios())
    reordered = data.draw(st.permutations(entries))
    before_a = {t: b for t, b, _a, _d in entries}
    after_a = {t: a for t, _b, a, _d in entries}
    intentional_a = {t: d for t, _b, _a, d in entries}
    before_b = {t: b for t, b, _a, _d in reordered}
    after_b = {t: a for t, _b, a, _d in reordered}
    intentional_b = {t: d for t, _b, _a, d in reordered}
    ok_a, problems_a = rw.check_counts(before_a, after_a, False,
                                       intentional=intentional_a)
    ok_b, problems_b = rw.check_counts(before_b, after_b, False,
                                       intentional=intentional_b)
    assert ok_a == ok_b
    assert problems_a == problems_b
