import asyncio
import json
import os
import sys
import warnings
import pytest
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import shared.tools.lineup as lineup_module
import shared.tools.team.lineups_rotations as rotations_module
from shared.tools.lineup import get_lineup_stats
from shared.tools.lineup_matrix import get_lineup_matchup_matrix
from shared.tools.team import get_lineups, get_rotation_check

FIX = Path(__file__).resolve().parent / "fixtures"

STATS_CASES = {
    "stats_bos_2024": {"team": "BOS", "season": "2024-25"},
    "stats_nyk_2023_m50": {"team": "NYK", "season": "2023-24", "min_possessions": 50},
    "stats_lal_2025": {"team": "LAL", "season": "2025-26"},
    "stats_gsw_2024_m200": {"team": "GSW", "season": "2024-25", "min_possessions": 200},
}

MATRIX_CASES = {
    "matrix_bos_nyk_2024": {"team_a": "BOS", "team_b": "NYK", "season": "2024-25"},
    "matrix_lal_gsw_2023": {"team_a": "LAL", "team_b": "GSW", "season": "2023-24"},
    "matrix_bos_nyk_2025_m5": {"team_a": "BOS", "team_b": "NYK", "season": "2025-26", "min_minutes": 5},
}

ERROR_CASES = {
    "err_stats_bad_team": (get_lineup_stats, {"team": "Not A Real Team XYZ"}),
    "err_matrix_bad_team": (get_lineup_matchup_matrix, {"team_a": "Not A Real Team XYZ", "team_b": "BOS"}),
    "err_matrix_same_team": (get_lineup_matchup_matrix, {"team_a": "BOS", "team_b": "BOS"}),
}


def _strip_build_provenance(node):
    if isinstance(node, dict):
        node.pop("warehouse_sha256", None)
        for v in node.values():
            _strip_build_provenance(v)
    elif isinstance(node, list):
        for v in node:
            _strip_build_provenance(v)


def _norm(out):
    obj = json.loads(json.dumps(out, default=str, sort_keys=True))
    _strip_build_provenance(obj)
    return obj


def _load(name):
    obj = json.loads((FIX / f"{name}.json").read_text())
    _strip_build_provenance(obj)
    return obj


def _max_of_5(fn, kwargs):
    fn.invoke(kwargs)
    best = 0.0
    for _ in range(5):
        t0 = time.perf_counter()
        fn.invoke(kwargs)
        best = max(best, (time.perf_counter() - t0) * 1000)
    return best


def _median_of_5(fn, kwargs):
    fn.invoke(kwargs)
    samples = []
    for _ in range(5):
        t0 = time.perf_counter()
        fn.invoke(kwargs)
        samples.append((time.perf_counter() - t0) * 1000)
    return sorted(samples)[len(samples) // 2]


@pytest.mark.canonical_warehouse
def test_lineup_stats_matches_pre_pushdown_output():
    for name, kwargs in STATS_CASES.items():
        assert _norm(get_lineup_stats.invoke(kwargs)) == _load(name)


@pytest.mark.canonical_warehouse
def test_lineup_matchup_matrix_matches_pre_pushdown_output():
    for name, kwargs in MATRIX_CASES.items():
        assert _norm(get_lineup_matchup_matrix.invoke(kwargs)) == _load(name)


def test_error_paths_unchanged():
    for name, (fn, kwargs) in ERROR_CASES.items():
        assert _norm(fn.invoke(kwargs)) == _load(name)


def test_lineup_stats_latency_report():
    for name, kwargs in STATS_CASES.items():
        ms = _max_of_5(get_lineup_stats, kwargs)
        if ms >= 150:
            warnings.warn(f"{name}: max-of-5 latency {ms:.0f}ms over 150ms budget", stacklevel=1)


def test_lineup_matchup_matrix_latency_report():
    for name, kwargs in MATRIX_CASES.items():
        ms = _median_of_5(get_lineup_matchup_matrix, kwargs)
        if ms >= 200:
            warnings.warn(f"{name}: median-of-5 latency {ms:.0f}ms over 200ms budget", stacklevel=1)


COLD_LATENCY_PROBES = {
    "get_lineup_stats": (get_lineup_stats, {"team": "BOS", "season": "2024-25"}),
    "get_lineups": (get_lineups, {"team_id": "BOS", "season": "2024-25"}),
    "get_rotation_check": (get_rotation_check, {"team": "BOS", "season": "2024-25"}),
}

VIRTUALIZED_CI_RUNNER_BUDGET_SCALE = 2
LOCAL_MACHINE_BUDGET_SCALE = 1
BUDGET_SCALE = (
    VIRTUALIZED_CI_RUNNER_BUDGET_SCALE if os.environ.get("CI") else LOCAL_MACHINE_BUDGET_SCALE
)
COLD_BUDGET_MS = 150 * BUDGET_SCALE


def _invoke_probe(fn, kwargs):
    if getattr(fn, "coroutine", None):
        return asyncio.run(fn.ainvoke(kwargs))
    return fn.invoke(kwargs)


def _cold_median_of_5(fn, kwargs):
    samples = []
    for _ in range(5):
        lineup_module._AGGS_CACHE.clear()
        rotations_module._HIST_LINEUP_ROWS_CACHE.clear()
        t0 = time.perf_counter()
        _invoke_probe(fn, kwargs)
        samples.append((time.perf_counter() - t0) * 1000)
    return sorted(samples)[len(samples) // 2], samples


@pytest.mark.skipif(
    not (Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb").exists(),
    reason="warehouse absent",
)
@pytest.mark.parametrize("name", sorted(COLD_LATENCY_PROBES))
def test_lineup_cold_latency_within_budget(name):
    fn, kwargs = COLD_LATENCY_PROBES[name]
    median, samples = _cold_median_of_5(fn, kwargs)
    assert median < COLD_BUDGET_MS, (
        f"{name} cold median latency {median:.0f}ms exceeds the {COLD_BUDGET_MS}ms budget "
        f"(samples: {[int(t) for t in samples]}) — keep lineup aggregation pushed into DuckDB"
    )
