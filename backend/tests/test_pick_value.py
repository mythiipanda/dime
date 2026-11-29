import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league import get_pick_value
from shared.tools.league.pick_value import _parse_slots, _evening_slot


def test_parse_slots_accepts_commas_spaces_and_hash_prefixes():
    slots, bad = _parse_slots("5, 18 #3")
    assert slots == [5, 18, 3]
    assert bad == []


def test_parse_slots_flags_garbage():
    slots, bad = _parse_slots("five,18")
    assert slots == [18]
    assert bad == ["five"]


def test_evening_slot_picks_nearest_curve_value():
    curve = {1: 1.0, 5: 0.7, 10: 0.5, 20: 0.25}
    evening = _evening_slot(0.48, curve)
    assert evening["slot"] == 10


def test_comparison_balanced_within_band():
    res = get_pick_value.invoke({"side_a": "1", "side_b": "1"})
    if res["ok"] is False:
        pytest.skip("silver_draft_value_curve not seeded in this warehouse")
    assert res["comparison"]["verdict"] == "balanced"
    assert res["comparison"]["ratio_a_over_b"] == pytest.approx(1.0)


def test_lopsided_package_reports_heavier_side_and_evening_slot():
    res = get_pick_value.invoke({"side_a": "1", "side_b": "28,29,30"})
    if res["ok"] is False:
        pytest.skip("silver_draft_value_curve not seeded in this warehouse")
    assert res["comparison"]["verdict"] == "side_a_heavier"
    assert "evening_slot" in res["comparison"]
    assert res["comparison"]["gap_value_m"] > 0
    assert res["comparison"]["evening_note"]


def test_single_side_is_valuation_only():
    res = get_pick_value.invoke({"side_a": "5,18"})
    if res["ok"] is False:
        pytest.skip("silver_draft_value_curve not seeded in this warehouse")
    assert "comparison" not in res
    a = res["side_a"]
    assert a["total_index"] == pytest.approx(
        sum(p["value_index"] for p in a["per_pick"]), abs=1e-3)
    assert a["total_value_m"] == pytest.approx(
        sum(p["est_value_m"] for p in a["per_pick"]), abs=0.2)


def test_methodology_checks_declared():
    res = get_pick_value.invoke({"side_a": "3"})
    if res["ok"] is False:
        pytest.skip("silver_draft_value_curve not seeded in this warehouse")
    rules = {c["rule"]: c["checked"] for c in res["checks"]}
    assert rules["time discounting"] is False
    assert rules["protections"] is False
    assert rules["valuation basis"] is True


def test_out_of_range_slots_error_honestly():
    res = get_pick_value.invoke({"side_a": "0,61"})
    assert res["ok"] is False
    assert "outside the draft range" in res["error"]


def test_unparseable_slots_error_honestly():
    res = get_pick_value.invoke({"side_a": "five"})
    assert res["ok"] is False
    assert "unparseable" in res["error"]


def test_empty_input_errors():
    res = get_pick_value.invoke({"side_a": "", "side_b": ""})
    assert res["ok"] is False
    assert "no slots" in res["error"]


def test_no_hardcoded_season_pins():
    import inspect
    from shared.tools.league import pick_value as pv

    src = inspect.getsource(pv)
    assert "'2025-26'" not in src and '"2025-26"' not in src
    assert "'2026-27'" not in src and '"2026-27"' not in src
