import json
import os
import sys
import time
from pathlib import Path

import pytest

os.environ.setdefault("DIME_CONNECT_RETRIES", "2")
os.environ.setdefault("DIME_CONNECT_BACKOFF_S", "0.02")
os.environ.setdefault("DIME_LIVE_BACKOFF_S", "0.02")


_DURATION_FRAGMENTS = {}
_DURATION_ACTIVE = False
_DURATION_COSTS = None


def _duration_costs():
    global _DURATION_COSTS
    if _DURATION_COSTS is not None:
        return _DURATION_COSTS
    configured = os.environ.get("DIME_TEST_DURATION_MANIFEST", "")
    path = Path(configured) if configured else Path(__file__).resolve().parents[1] / "test-durations.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        files = payload.get("files", {})
        _DURATION_COSTS = {str(name): int(value) for name, value in files.items() if isinstance(value, int) and value >= 0}
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        _DURATION_COSTS = {}
    return _DURATION_COSTS


def pytest_collection_modifyitems(config, items):
    if os.environ.get("DIME_DURATION_ORDER", "1") == "0":
        return
    if not hasattr(config, "workerinput"):
        return
    costs = _duration_costs()
    if not costs:
        return
    values = sorted(costs.values())
    fallback = values[len(values) // 2] if values else 0

    def order(item):
        test_file = str(item.nodeid).split("::", 1)[0]
        return -costs.get(test_file, fallback), test_file

    items.sort(key=order)


def pytest_configure(config):
    global _DURATION_ACTIVE
    config.addinivalue_line(
        "markers",
        "canonical_warehouse: pinned to the canonical warehouse build, "
        "not the published release pack that CI fetches")
    duration_dir = os.environ.get("DIME_PYTEST_DURATION_DIR", "")
    xdist_controller = bool(getattr(config.option, "numprocesses", 0)) and not hasattr(config, "workerinput")
    _DURATION_FRAGMENTS.clear()
    _DURATION_ACTIVE = bool(duration_dir) and not xdist_controller


def pytest_runtest_logreport(report):
    if not _DURATION_ACTIVE:
        return
    test_file = str(report.nodeid).split("::", 1)[0]
    started = report.start or report.stop or time.time()
    stopped = report.stop or started
    row = _DURATION_FRAGMENTS.setdefault(test_file, {
        "started": started,
        "stopped": stopped,
        "failed": False,
    })
    row["started"] = min(row["started"], started)
    row["stopped"] = max(row["stopped"], stopped)
    row["failed"] = row["failed"] or report.outcome == "failed"


def pytest_sessionfinish(session, exitstatus):
    if not _DURATION_ACTIVE or not _DURATION_FRAGMENTS:
        return
    records = []
    for test_file in sorted(_DURATION_FRAGMENTS):
        row = _DURATION_FRAGMENTS[test_file]
        records.append({
            "file": test_file,
            "started_ms": int(row["started"] * 1000 + 0.5),
            "duration_ms": max(0, int((row["stopped"] - row["started"]) * 1000 + 0.5)),
            "failed": bool(row["failed"]),
        })
    worker = os.environ.get("PYTEST_XDIST_WORKER", "main")
    run_id = os.environ.get("PYTEST_XDIST_TESTRUNUID", "local")
    target_dir = Path(os.environ.get("DIME_PYTEST_DURATION_DIR", ""))
    target = target_dir / f"{run_id}-{worker}-{os.getpid()}.json"
    temporary = target.with_name(f"{target.name}.tmp")
    payload = {"schema_version": 1, "records": records}
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        temporary.replace(target)
    except OSError as error:
        print(f"pytest duration telemetry write failed: {error}", file=sys.stderr)


@pytest.fixture(autouse=True)
def _fresh_season_cache():
    from shared.tools import _core

    _core.last_completed_season_cache_clear()
    yield
    _core.last_completed_season_cache_clear()


@pytest.fixture(autouse=True)
def _restore_warehouse_schema_state():
    from shared.tools.league import sql_schema

    schema_snapshot = dict(sql_schema._schema_cache)
    span_snapshot = dict(sql_schema._season_span_cache)
    yield
    sql_schema._schema_cache.clear()
    sql_schema._schema_cache.update(schema_snapshot)
    sql_schema._season_span_cache.clear()
    sql_schema._season_span_cache.update(span_snapshot)


@pytest.fixture(autouse=True)
def canonical_warehouse():
    from shared import store

    original = store.DB_PATH
    store.DB_PATH = store.CANONICAL_DB_PATH
    yield store.DB_PATH
    store.DB_PATH = original
