import asyncio
import os
import statistics
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.python_tools import catalogue

pytestmark = pytest.mark.skipif(
    not (Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb").exists(),
    reason="warehouse absent",
)

BASE_BUDGETS_MS = {
    "get_shot_chart": 150,
    "get_wowy": 150,
    "get_draft_board": 150,
    "get_cap_table": 150,
    "get_lineup_stats": 150,
    "get_lineup_on_off": 150,
    "get_lineup_matchup_matrix": 150,
    "get_on_off": 150,
    "search_shots": 150,
    "get_career_arc": 150,
    "get_shot_compare": 150,
    "get_defensive_matchups": 150,
    "get_availability_impact": 150,
    "get_era_comps": 150,
    "get_clutch_stats": 150,
    "get_wpa_leaders": 150,
    "get_streaks": 150,
}

VIRTUALIZED_CI_RUNNER_BUDGET_SCALE = 2
LOCAL_MACHINE_BUDGET_SCALE = 1
BUDGET_SCALE = (
    VIRTUALIZED_CI_RUNNER_BUDGET_SCALE if os.environ.get("CI") else LOCAL_MACHINE_BUDGET_SCALE
)
BUDGETS_MS = {name: budget * BUDGET_SCALE for name, budget in BASE_BUDGETS_MS.items()}

PROBES = {
    "get_shot_chart": {"player": "Jayson Tatum"},
    "get_wowy": {"player": "Jayson Tatum"},
    "get_draft_board": {},
    "get_cap_table": {"team": "BOS"},
    "get_lineup_stats": {"team": "BOS"},
    "get_lineup_on_off": {"team": "BOS", "players": "Jayson Tatum, Jaylen Brown"},
    "get_lineup_matchup_matrix": {"team_a": "BOS", "team_b": "MIA"},
    "get_on_off": {"player_id": 1628369, "team_id": 1610612738},
    "search_shots": {"player": "Jayson Tatum"},
    "get_career_arc": {"player": "Jayson Tatum"},
    "get_shot_compare": {"player": "Jayson Tatum"},
    "get_defensive_matchups": {"player": "Jayson Tatum"},
    "get_availability_impact": {"season": "2024-25"},
    "get_era_comps": {"player_id": 1628369, "season": "2024-25"},
    "get_clutch_stats": {"season": "2024-25"},
    "get_wpa_leaders": {"season": "2024-25"},
    "get_streaks": {"stat": "points", "threshold": 30, "scope": "player", "season": "2025-26"},
}


async def _probe(item, kwargs):
    if getattr(item, "coroutine", None):
        return await item.ainvoke(kwargs)
    return item.invoke(kwargs)


@pytest.mark.parametrize("name", sorted(BUDGETS_MS))
def test_warm_latency_within_budget(name):
    item = catalogue().get(name)
    assert item is not None, f"{name} missing from the registry — update the budget table"
    kwargs = PROBES[name]
    for _ in range(3):
        asyncio.run(asyncio.wait_for(_probe(item, kwargs), timeout=60))
    times = []
    for _ in range(5):
        t0 = time.monotonic()
        asyncio.run(asyncio.wait_for(_probe(item, kwargs), timeout=60))
        times.append((time.monotonic() - t0) * 1000)
    best = min(times)
    budget = BUDGETS_MS[name]
    assert best < budget, (
        f"{name} warm latency {best:.0f}ms exceeds the {budget}ms budget "
        f"(samples: {[int(t) for t in times]}) — optimize the query or justify a budget bump"
    )


def test_wpa_cold_population_within_budget():
    import shared.tools.wpa as wpa_module

    item = catalogue().get("get_wpa_leaders")
    assert item is not None, "get_wpa_leaders missing from the registry — update the budget table"
    kwargs = PROBES["get_wpa_leaders"]
    times = []
    for _ in range(3):
        wpa_module._WPA_PLAYERS_CACHE.clear()
        t0 = time.monotonic()
        asyncio.run(asyncio.wait_for(_probe(item, kwargs), timeout=60))
        times.append((time.monotonic() - t0) * 1000)
    median = statistics.median(times)
    budget = 2500
    assert median < budget, (
        f"get_wpa_leaders cold population {median:.0f}ms exceeds the {budget}ms budget "
        f"(samples: {[int(t) for t in times]}) — keep the scan pushed down into DuckDB"
    )
