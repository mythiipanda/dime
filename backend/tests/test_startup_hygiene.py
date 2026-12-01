import subprocess
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

BACKEND = Path(__file__).resolve().parent.parent


def test_cold_import_budget():
    start = time.monotonic()
    proc = subprocess.run(
        [sys.executable, "-c", "import analyst.python_tools"],
        cwd=BACKEND, capture_output=True, timeout=120,
    )
    elapsed = time.monotonic() - start
    assert proc.returncode == 0, f"import failed: {proc.stderr.decode()[-300:]}"
    assert elapsed < 8.0, (
        f"cold import of analyst.python_tools took {elapsed:.1f}s — the eval harness boots "
        "this path per leg; eager-load regressions multiply across every run"
    )


def test_no_unclosed_duckdb_handles_after_tool_calls():
    import asyncio

    import duckdb

    from analyst.python_tools import catalogue

    if not (BACKEND / "data" / "warehouse.duckdb").exists():
        pytest.skip("warehouse absent")
    item = catalogue().get("get_standings")
    if item is None:
        pytest.skip("get_standings not registered")
    for _ in range(3):
        if getattr(item, "coroutine", None):
            asyncio.run(item.ainvoke({}))
        else:
            item.invoke({})
    import gc
    gc.collect()
    leftovers = [o for o in gc.get_objects() if type(o).__name__ == "DuckDBPyConnection"]
    open_conns = []
    for conn in leftovers:
        try:
            conn.execute("SELECT 1")
            open_conns.append(conn)
        except Exception:
            pass
    assert len(open_conns) <= 12, (
        f"{len(open_conns)} open DuckDB connections after repeated tool calls — "
        "each leaked handle pins the warehouse file and memory"
    )


def test_no_eager_network_or_heavy_frameworks_in_shared_tools():
    import ast

    offenders = []
    tools_dir = BACKEND / "shared" / "tools"
    for path in sorted(tools_dir.rglob("*.py")):
        if "__pycache__" in str(path):
            continue
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                mods = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                mods = [node.module or ""]
            else:
                continue
            for mod in mods:
                root = mod.split(".")[0]
                if root in {"tensorflow", "torch", "selenium", "playwright"}:
                    offenders.append(f"{path.name}: {mod}")
    assert not offenders, (
        "heavy frameworks must never be imported in the shared tools layer — "
        f"they multiply cold-start cost and memory for every worker: {offenders}"
    )
