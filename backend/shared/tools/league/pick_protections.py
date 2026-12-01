import re
from typing import Any

_TOP_N = re.compile(r"^\s*(?:top[ -]?(\d+)|#\s*(\d+))\s*protected\s*$", re.IGNORECASE)
_RANGE = re.compile(r"^\s*protected\s+(\d+)\s*[-–]\s*(\d+)\s*$", re.IGNORECASE)


def parse_protection(text: object) -> dict[str, Any] | None:
    raw = str(text or "").strip()
    if not raw or raw.lower() in ("unprotected", "none", "no protection"):
        return None
    top = _TOP_N.match(raw)
    if top:
        n = int(top.group(1) or top.group(2))
        return {"kind": "top_n", "n": n}
    rng = _RANGE.match(raw)
    if rng:
        lo, hi = int(rng.group(1)), int(rng.group(2))
        if lo <= hi:
            return {"kind": "range", "lo": lo, "hi": hi}
        return {"kind": "unparseable", "raw": raw}
    return {"kind": "unparseable", "raw": raw}


def conveys_at_position(protection: object, position: int) -> bool | None:
    parsed = parse_protection(protection)
    if parsed is None:
        return True
    if parsed["kind"] == "unparseable":
        return None
    pos = int(position)
    if parsed["kind"] == "top_n":
        return pos > parsed["n"]
    return pos < parsed["lo"] or pos > parsed["hi"]


def resolve_conveyance(chain: list[dict[str, Any]],
                       positions: dict[int, int]) -> dict[str, Any]:
    ordered = sorted(chain, key=lambda r: int(r.get("draft_year", 0)))
    for row in ordered:
        year = int(row.get("draft_year", 0))
        pos = positions.get(year)
        if pos is None:
            return {"outcome": "unresolved",
                    "reason": f"no draft position given for {year}",
                    "years_walked": year - int(ordered[0].get("draft_year", 0))}
        conveys = conveys_at_position(row.get("protection"), pos)
        if conveys is None:
            return {"outcome": "unresolved",
                    "reason": "unparseable protection",
                    "years_walked": year - int(ordered[0].get("draft_year", 0))}
        if conveys:
            return {"outcome": "conveys", "year": year,
                    "years_walked": year - int(ordered[0].get("draft_year", 0))}
    last = int(ordered[-1].get("draft_year", 0)) if ordered else 0
    first = int(ordered[0].get("draft_year", 0)) if ordered else 0
    return {"outcome": "extinguished", "year": last,
            "years_walked": last - first}


def swap_outcome(pos_orig: int, pos_holder: int) -> dict[str, int | str]:
    a, b = int(pos_orig), int(pos_holder)
    if a == b:
        return {"exercised": False, "holder_gets": a, "orig_gets": a,
                "reason": "same slot"}
    better, worse = min(a, b), max(a, b)
    return {"exercised": pos_holder > pos_orig, "holder_gets": better,
            "orig_gets": worse,
            "reason": "holder takes the more favorable slot"}


def protection_summary(text: object) -> str:
    parsed = parse_protection(text)
    if parsed is None:
        return "unprotected"
    if parsed["kind"] == "unparseable":
        return f"unparseable protection: {parsed['raw'][:80]}"
    if parsed["kind"] == "top_n":
        return f"conveys only if it falls outside the top {parsed['n']}"
    return (f"conveys only if it falls outside slots "
            f"{parsed['lo']}-{parsed['hi']}")
