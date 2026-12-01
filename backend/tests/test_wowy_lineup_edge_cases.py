import asyncio
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

pytestmark = pytest.mark.skipif(
    not (Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb").exists(),
    reason="warehouse absent",
)

from analyst.python_tools import catalogue


def scan_nonfinite(obj, path="$"):
    hits = []
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        hits.append(path)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            hits.extend(scan_nonfinite(v, f"{path}.{k}"))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            hits.extend(scan_nonfinite(v, f"{path}[{i}]"))
    return hits


async def probe(item, kwargs):
    if getattr(item, "coroutine", None):
        return await item.ainvoke(kwargs)
    return item.invoke(kwargs)


TRADED_PLAYER = "1630208"


@pytest.mark.parametrize("tool", ["get_wowy", "get_lineup_stats", "get_lineup_on_off"])
def test_traded_player_never_raises_and_stays_finite(tool):
    item = catalogue()[tool]
    fields = getattr(item.args_schema, "model_fields", None) or {}
    required = [f for f, s in fields.items() if s.is_required()]
    kwargs = {}
    for f in required:
        if "players" in f:
            kwargs[f] = "Jayson Tatum, Jaylen Brown"
        elif "player" in f:
            kwargs[f] = TRADED_PLAYER
        elif "team" in f:
            kwargs[f] = "BOS"
    if not kwargs:
        pytest.skip(f"{tool} has unmappable required args")
    res = asyncio.run(asyncio.wait_for(probe(item, kwargs), timeout=60))
    assert isinstance(res, dict), f"{tool} must return an envelope, never raise"
    assert not scan_nonfinite(res), f"{tool} output carries NaN/Infinity"


@pytest.mark.parametrize("tool", ["get_wowy", "get_lineup_stats", "get_lineup_on_off"])
def test_future_season_no_fabricated_rows(tool):
    item = catalogue()[tool]
    fields = getattr(item.args_schema, "model_fields", None) or {}
    required = [f for f, s in fields.items() if s.is_required()]
    kwargs = {}
    for f in required:
        if "players" in f:
            kwargs[f] = "Jayson Tatum, Jaylen Brown"
        elif "player" in f:
            kwargs[f] = TRADED_PLAYER
        elif "team" in f:
            kwargs[f] = "BOS"
    kwargs["season"] = "2044-45"
    try:
        res = asyncio.run(asyncio.wait_for(probe(item, kwargs), timeout=60))
    except Exception:
        return
    if isinstance(res, dict) and res.get("ok"):
        rows = res.get("rows") or []
        assert not rows, (
            f"{tool} returned rows for 2044-45 — games that have not been played; "
            "undisclosed fallback or fabrication"
        )


def test_envelope_shape_on_unknown_player():
    item = catalogue()["get_wowy"]
    res = asyncio.run(asyncio.wait_for(probe(item, {"player": "No Such Playerxyz"}), timeout=60))
    assert isinstance(res, dict)
    assert "ok" in res, "every outcome must carry the ok flag"
    if not res.get("ok"):
        assert str(res.get("error", "")).strip(), "failures must explain themselves"
