import os

import pytest

os.environ.setdefault("DIME_CONNECT_RETRIES", "2")
os.environ.setdefault("DIME_CONNECT_BACKOFF_S", "0.02")
os.environ.setdefault("DIME_LIVE_BACKOFF_S", "0.02")


def pytest_configure(config):
    config.addinivalue_line(
        "markers",
        "canonical_warehouse: pinned to the canonical warehouse build, "
        "not the published release pack that CI fetches")


@pytest.fixture(autouse=True)
def _fresh_season_cache():
    from shared.tools import _core

    _core.last_completed_season_cache_clear()
    yield
    _core.last_completed_season_cache_clear()


@pytest.fixture(autouse=True)
def canonical_warehouse():
    from shared import store

    original = store.DB_PATH
    store.DB_PATH = store.CANONICAL_DB_PATH
    yield store.DB_PATH
    store.DB_PATH = original
