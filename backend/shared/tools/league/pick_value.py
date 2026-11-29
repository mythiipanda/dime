import re
from typing import Any

from langchain_core.tools import tool

from ._helpers import _owned_connection, _warehouse_tables
from .draft_capital import PICK_ONE_VALUE_M, _curve, _picks_season

FAIR_BAND = 0.10
MAX_SLOT = 60


def _parse_slots(raw: str) -> tuple[list[int], list[str]]:
    slots: list[int] = []
    bad: list[str] = []
    for piece in re.split(r"[,\s]+", str(raw or "")):
        piece = piece.strip().lstrip("#")
        if not piece:
            continue
        try:
            slots.append(int(piece))
        except ValueError:
            bad.append(piece)
    return slots, bad


def _side(slots: list[int], curve: dict[int, float]) -> dict[str, Any]:
    per_pick = []
    for slot in slots:
        idx = curve.get(slot)
        per_pick.append({
            "slot": slot,
            "round": 1 if slot <= 30 else 2,
            "value_index": round(idx, 4) if idx is not None else None,
            "est_value_m": round(idx * PICK_ONE_VALUE_M, 1) if idx is not None else None,
        })
    total_index = round(sum(p["value_index"] or 0.0 for p in per_pick), 4)
    return {
        "slots": slots,
        "per_pick": per_pick,
        "total_index": total_index,
        "total_value_m": round(total_index * PICK_ONE_VALUE_M, 1),
    }


def _evening_slot(gap_index: float, curve: dict[int, float]) -> dict[str, Any] | None:
    if gap_index <= 0 or not curve:
        return None
    best = min(curve.items(), key=lambda kv: abs(kv[1] - gap_index))
    return {
        "slot": best[0],
        "value_index": round(best[1], 4),
        "est_value_m": round(best[1] * PICK_ONE_VALUE_M, 1),
    }


@tool(description='Draft-pick trade-value comparison on the empirical '
                  'draft-value curve: is this package of picks fair value '
                  'for that one. Pass each side as comma-separated slots '
                  '(side_a="5,18", side_b="3"); with only side_a given, '
                  'returns valuation without comparison. Returns per-pick '
                  'curve index and dollar-anchored value, side totals, the '
                  'ratio between them, a balanced/heavier verdict inside a '
                  'declared fairness band, and — when one side is heavier '
                  '— the single slot whose value best closes the gap. Use '
                  'for trade-up/trade-down arithmetic rather than computing '
                  'pick value by hand. Requires seeded '
                  'silver_draft_value_curve.')
def get_pick_value(side_a: str = "", side_b: str = "") -> dict[str, Any]:
    a_slots, a_bad = _parse_slots(side_a)
    b_slots, b_bad = _parse_slots(side_b)
    if a_bad or b_bad:
        return {"tool": "get_pick_value", "ok": False,
                "error": (f"unparseable slot values: "
                          f"{a_bad + b_bad}; pass comma-separated integers "
                          f"like side_a=\"5,18\"")}
    if not a_slots and not b_slots:
        return {"tool": "get_pick_value", "ok": False,
                "error": "no slots given; pass at least one side, e.g. "
                         "side_a=\"5,18\", side_b=\"3\""}
    out_of_range = sorted({s for s in a_slots + b_slots
                           if s < 1 or s > MAX_SLOT})
    if out_of_range:
        return {"tool": "get_pick_value", "ok": False,
                "error": (f"slots {out_of_range} are outside the draft "
                          f"range 1-{MAX_SLOT}")}
    with _owned_connection(None, read_only=True) as con:
        if "silver_draft_value_curve" not in _warehouse_tables(con):
            return {"tool": "get_pick_value", "ok": False,
                    "error": ("silver_draft_value_curve is not seeded in "
                              "this warehouse; run the draft-value seeder "
                              "on a scratch copy first")}
        season = _picks_season(con)
        curve = _curve(con)
    missing = sorted({s for s in a_slots + b_slots if s not in curve})
    if missing:
        return {"tool": "get_pick_value", "ok": False,
                "error": (f"no curve values for slots {missing} in season "
                          f"{season}; the curve covers slots "
                          f"{min(curve)}-{max(curve)}" if curve else
                          "the value curve is empty")}
    out: dict[str, Any] = {"tool": "get_pick_value", "ok": True,
                           "curve_season": season}
    if a_slots:
        out["side_a"] = _side(a_slots, curve)
    if b_slots:
        out["side_b"] = _side(b_slots, curve)
    checks = [
        {"rule": "valuation basis", "checked": True,
         "note": (f"value_index derives from silver_hist_draft + "
                  f"silver_raptor_player career outcomes 1997-2015; "
                  f"est_value_m anchors slot 1 at {PICK_ONE_VALUE_M:g}M")},
        {"rule": "fairness band", "checked": True,
         "note": (f"balanced within +/-{FAIR_BAND:.0%} of ratio 1.0 — a "
                  f"market convention, not an empirical measurement")},
        {"rule": "time discounting", "checked": False,
         "note": ("slots are valued identically across draft years; a "
                  "future pick carries no discount versus this year's")},
        {"rule": "protections", "checked": False,
         "note": ("slots compared at face value; protected or conditional "
                  "picks are not probability-weighted")},
    ]
    out["checks"] = checks
    if not (a_slots and b_slots):
        return out
    a_total = out["side_a"]["total_index"]
    b_total = out["side_b"]["total_index"]
    if b_total == 0:
        return out
    ratio = a_total / b_total
    comparison: dict[str, Any] = {
        "ratio_a_over_b": round(ratio, 3),
        "gap_index": round(abs(a_total - b_total), 4),
        "gap_value_m": round(abs(a_total - b_total) * PICK_ONE_VALUE_M, 1),
    }
    if abs(ratio - 1.0) <= FAIR_BAND:
        comparison["verdict"] = "balanced"
    else:
        heavier = "side_a" if ratio > 1.0 else "side_b"
        comparison["verdict"] = f"{heavier}_heavier"
        evening = _evening_slot(abs(a_total - b_total), curve)
        if evening:
            comparison["evening_slot"] = evening
            comparison["evening_note"] = (
                f"adding roughly the #{evening['slot']} pick to the lighter "
                f"side closes the gap (index {evening['value_index']})")
    out["comparison"] = comparison
    return out
