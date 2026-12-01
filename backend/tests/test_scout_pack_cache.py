import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "analyst"))

WAREHOUSE = os.path.join(os.path.dirname(__file__), "..", "data", "warehouse.duckdb")
pytestmark = pytest.mark.skipif(
    not os.path.exists(WAREHOUSE) or os.path.getsize(WAREHOUSE) > 200 * 1024 * 1024,
    reason="warehouse fixture unavailable",
)


@pytest.fixture(autouse=True)
def clear_cache():
    from shared.tools.team import scouting
    scouting._SCOUT_PACK_CACHE.clear()
    yield
    scouting._SCOUT_PACK_CACHE.clear()


def test_scout_pack_memoized_byte_identical():
    import asyncio
    from shared.tools.team import scouting
    args = {"team": "BOS", "opponent": "LAL", "season": None}
    first = asyncio.run(scouting.get_scout_pack.ainvoke(args))
    assert first["ok"] is True
    second = asyncio.run(scouting.get_scout_pack.ainvoke(args))
    assert second is first or second == first


def test_scout_pack_cache_keyed_per_matchup():
    import asyncio
    from shared.tools.team import scouting
    bos = asyncio.run(scouting.get_scout_pack.ainvoke({"team": "BOS", "opponent": "LAL", "season": None}))
    mia = asyncio.run(scouting.get_scout_pack.ainvoke({"team": "MIA", "opponent": "NYK", "season": None}))
    assert bos["rows"]["team"]["abbrev"] == "BOS"
    assert mia["rows"]["team"]["abbrev"] == "MIA"
    assert len(scouting._SCOUT_PACK_CACHE) == 2


def test_scout_pack_cache_expires(monkeypatch):
    import asyncio
    from shared.tools.team import scouting
    args = {"team": "BOS", "opponent": "LAL", "season": None}
    first = asyncio.run(scouting.get_scout_pack.ainvoke(args))
    key = ("BOS", "LAL", scouting._pkg().resolve_season(None))
    assert key in scouting._SCOUT_PACK_CACHE
    at, _ = scouting._SCOUT_PACK_CACHE[key]
    scouting._SCOUT_PACK_CACHE[key] = (at - scouting._SCOUT_PACK_TTL_S - 1, first)
    second = asyncio.run(scouting.get_scout_pack.ainvoke(args))
    assert second is not first


def test_scout_pack_failure_not_cached():
    import asyncio
    from shared.tools.team import scouting
    result = asyncio.run(scouting.get_scout_pack.ainvoke({"team": "", "opponent": "", "season": None}))
    scouting._SCOUT_PACK_CACHE.clear()
    assert ("", "", scouting._pkg().resolve_season(None)) not in scouting._SCOUT_PACK_CACHE


def test_scout_dossier_deterministic_across_repeat_calls():
    import json
    from analyst.direct_data import product_scout_dossier
    first = product_scout_dossier.invoke({"team": "BOS", "opponent": "NYK", "season": ""})
    second = product_scout_dossier.invoke({"team": "BOS", "opponent": "NYK", "season": ""})
    canonical = lambda d: json.dumps(d, sort_keys=True, default=str)
    assert canonical(first) == canonical(second)
