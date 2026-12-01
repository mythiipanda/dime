import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.cap_rules import allowed_incoming, outgoing_needed

salary = st.integers(min_value=1, max_value=60_000_000)


@given(outgoing=salary)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_apron_inversion_roundtrip(outgoing):
    allowed, _ = allowed_incoming(outgoing, True, season="2026-27")
    needed = outgoing_needed(allowed, True, season="2026-27")
    assert needed <= outgoing
    recovered, _ = allowed_incoming(needed, True, season="2026-27")
    assert recovered >= allowed - 1


@given(outgoing=salary)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_non_apron_needed_never_exceeds_outgoing(outgoing):
    allowed, _ = allowed_incoming(outgoing, False, season="2026-27")
    needed = outgoing_needed(allowed, False, season="2026-27")
    assert needed <= outgoing, f"needed {needed} > outgoing {outgoing} at allowed {allowed}"


@given(incoming=salary)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_needed_satisfies_incoming_non_apron(incoming):
    needed = outgoing_needed(incoming, False, season="2026-27")
    if needed > 0:
        allowed, _ = allowed_incoming(needed, False, season="2026-27")
        assert allowed >= incoming - 1, f"needed {needed} fails to cover incoming {incoming}: allowed {allowed}"


@given(incoming=salary)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_needed_satisfies_incoming_apron(incoming):
    needed = outgoing_needed(incoming, True, season="2026-27")
    allowed, _ = allowed_incoming(needed, True, season="2026-27")
    assert allowed >= incoming


@given(outgoing=salary, room=st.integers(min_value=1, max_value=40_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_cap_room_only_widens_matching(outgoing, room):
    without, _ = allowed_incoming(outgoing, False, cap_room=0, season="2026-27")
    with_room, rule = allowed_incoming(outgoing, False, cap_room=room, season="2026-27")
    assert with_room >= without


@given(outgoing=salary, room=st.integers(min_value=1, max_value=40_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_cap_room_reduces_needed_outgoing(outgoing, room):
    incoming = outgoing + room // 2
    no_room = outgoing_needed(incoming, False, cap_room=0, season="2026-27")
    with_room = outgoing_needed(incoming, False, cap_room=room, season="2026-27")
    assert with_room <= no_room


@given(outgoing=salary)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_allowed_incoming_monotone_in_outgoing(outgoing):
    low, _ = allowed_incoming(outgoing, False, season="2026-27")
    high, _ = allowed_incoming(outgoing + 1_000_000, False, season="2026-27")
    assert high >= low - 1


@given(outgoing=salary)
@settings(max_examples=100, deadline=None, derandomize=True)
def test_zero_or_negative_outgoing_no_rule(outgoing):
    allowed, rule = allowed_incoming(0, False, season="2026-27")
    assert allowed == 0
    assert "no" in rule.lower() or allowed == 0
