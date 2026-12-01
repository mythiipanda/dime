import asyncio
import json
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.python_tools import catalogue

pytestmark = pytest.mark.skipif(
    not (Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb").exists(),
    reason="warehouse absent",
)


def scan_nonfinite(obj, path="$"):
    hits = []
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        hits.append(path)
    elif isinstance(obj, dict):
        for key, value in obj.items():
            hits.extend(scan_nonfinite(value, f"{path}.{key}"))
    elif isinstance(obj, (list, tuple)):
        for index, value in enumerate(obj):
            hits.extend(scan_nonfinite(value, f"{path}[{index}]"))
    return hits


async def probe(item, kwargs):
    if getattr(item, "coroutine", None):
        return await item.ainvoke(kwargs)
    return item.invoke(kwargs)


def minimal_kwargs(item):
    fields = getattr(item.args_schema, "model_fields", None) or {}
    kwargs = {}
    for fname, f in fields.items():
        if not f.is_required():
            continue
        ann = str(f.annotation)
        if "str" in ann:
            if "player" in fname:
                kwargs[fname] = "Jayson Tatum"
            elif fname == "team" or "team" in fname.lower():
                kwargs[fname] = "BOS"
            else:
                kwargs[fname] = ""
        elif "int" in ann or "float" in ann:
            if "player" in fname:
                kwargs[fname] = 1628369
            elif "team" in fname:
                kwargs[fname] = 1610612738
            else:
                kwargs[fname] = 0
        else:
            return None
    return kwargs


def test_no_nan_or_infinity_in_any_tool_output():
    violators = []
    probed = 0
    for name, item in sorted(catalogue().items()):
        kwargs = minimal_kwargs(item)
        if kwargs is None and any(
            f.is_required() for f in (getattr(item.args_schema, "model_fields", None) or {}).values()
        ):
            continue
        probed += 1
        try:
            res = asyncio.run(asyncio.wait_for(probe(item, kwargs or {}), timeout=30))
        except Exception:
            continue
        hits = scan_nonfinite(res)[:3]
        if hits:
            violators.append(f"{name}: {hits}")
    assert probed >= 90, f"probe coverage collapsed ({probed})"
    assert not violators, (
        "tool outputs carry NaN/Infinity — JSON serializers emit invalid literals "
        f"that break downstream consumers: {violators[:8]}"
    )


DETERMINISM_PROBES = {
    "get_shot_chart": {"player": "Jayson Tatum"},
    "get_draft_board": {},
    "get_cap_table": {"team": "BOS"},
    "get_wowy": {"player": "Jayson Tatum"},
    "get_career_arc": {"player": "Jayson Tatum"},
    "search_shots": {"player": "Jayson Tatum"},
    "get_lineup_stats": {"team": "BOS"},
    "get_ratings": {},
    "get_standings": {},
    "get_rest_advantage": {},
}


@pytest.mark.parametrize("name", sorted(DETERMINISM_PROBES))
def test_rows_byte_identical_across_repeat_calls(name):
    item = catalogue().get(name)
    assert item is not None, f"{name} missing from the registry — update the probe table"
    serials = []
    for _ in range(3):
        res = asyncio.run(asyncio.wait_for(probe(item, DETERMINISM_PROBES[name]), timeout=60))
        rows = res.get("rows") if isinstance(res, dict) else None
        if rows is None:
            pytest.skip(f"{name} returned no rows payload in this fixture")
        serials.append(json.dumps(rows, sort_keys=True, default=str))
    assert len(set(serials)) == 1, (
        f"{name} rows differ across identical repeat calls — grouping or ordering depends on "
        "unspecified scan order (the get_shot_chart region-overwrite class); consumers "
        "comparing runs see phantom diffs"
    )
