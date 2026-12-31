import asyncio
import shutil
import tempfile
from pathlib import Path

import pytest

from shared import store
from shared.tools import WAREHOUSE_TOOLS


@pytest.fixture(scope="module", autouse=True)
def real_warehouse():
    src = Path(__file__).resolve().parents[1] / "data" / "warehouse.duckdb"
    if not src.exists():
        pytest.skip("warehouse fixture absent — CI provides it via ci_repro")
    with tempfile.TemporaryDirectory(prefix="dime-tool-smoke-") as directory:
        tmp = Path(directory) / "smoke.duckdb"
        shutil.copy(src, tmp)
        old_db, old_lock = store.DB_PATH, store.LOCK_PATH
        try:
            store.DB_PATH, store.LOCK_PATH = tmp, tmp.parent / ".write.lock"
            store.warehouse_tables_cache_clear()
            store.warehouse_pool_clear()
            yield tmp
        finally:
            store.DB_PATH, store.LOCK_PATH = old_db, old_lock
            store.warehouse_tables_cache_clear()
            store.warehouse_pool_clear()


ENTITY_FIXTURES = {
    "player": "Jayson Tatum",
    "player_name": "Jayson Tatum",
    "subject": "Jayson Tatum",
    "name": "Jayson Tatum",
    "team": "BOS",
    "team_name": "BOS",
    "team_abbr": "BOS",
    "season": "2025-26",
    "query": "Jayson Tatum points",
    "text": "Jayson Tatum",
    "date": "2026-01-15",
    "game_id": "0022500727",
    "legs": '[{"from":"BOS","to":"DEN","players":"Sam Hauser"}]',
    "sql": "SELECT COUNT(*) FROM silver_boxscores",
    "a": "Jayson Tatum",
    "b": "Jaylen Brown",
    "opponent": "Jaylen Brown",
    "question": "How many points did Jayson Tatum average?",
    "award": "MVP",
    "view": "winner",
    "entity_type": "player",
    "entity_id": "Jayson Tatum",
}

SKIP_NETWORK_TOOLS = {
    "search_nba", "run_python", "get_news", "web_search", "web_fetch",
    "get_injury_news", "resolve_entity",
}

def minimal_args(tool) -> dict | None:
    schema = tool.args_schema.model_json_schema() if tool.args_schema else {}
    props = schema.get("properties", {})
    required = set(schema.get("required", []))
    args = {}
    for param in required:
        if param in ENTITY_FIXTURES:
            args[param] = ENTITY_FIXTURES[param]
            continue
        spec = props.get(param, {})
        if "default" in spec:
            continue
        for key, value in ENTITY_FIXTURES.items():
            if key in param:
                args[param] = value
                break
        else:
            return None
    return args


def tools():
    return [t for t in WAREHOUSE_TOOLS if t.name not in SKIP_NETWORK_TOOLS]


@pytest.mark.parametrize("tool", tools(), ids=lambda t: t.name)
def test_tool_contract_smoke(tool):
    args = minimal_args(tool)
    if args is None:
        pytest.skip(f"{tool.name}: required params outside the fixture registry")
    try:
        result = asyncio.run(tool.ainvoke(args))
    except Exception as exc:
        pytest.fail(f"{tool.name} raised {type(exc).__name__}: {exc} "
                    "— a live tool must degrade honestly, never crash")
    assert isinstance(result, dict), (
        f"{tool.name} returned {type(result).__name__}, contract requires dict")
    if "ok" in result:
        assert isinstance(result["ok"], bool)
        if result["ok"] is False:
            assert result.get("error"), (
                f"{tool.name} failed without an error message — "
                "silent-empty class")


def test_registry_covers_majority():
    covered = sum(1 for t in tools() if minimal_args(t) is not None)
    total = len(tools())
    assert covered / total >= 0.6, (
        f"fixture registry covers {covered}/{total} tools — below the "
        "60% smoke floor; extend ENTITY_FIXTURES")
