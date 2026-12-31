import logging
import os
import random
import shutil
import sys
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import duckdb

from .. import file_lock


def _pkg():
    return sys.modules[__package__]


@contextmanager
def write_guard(timeout_s: float = 60.0):
    pkg = _pkg()
    Path(pkg.DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    with open(pkg.LOCK_PATH, "w") as fh:
        while True:
            try:
                file_lock.try_lock_exclusive(fh)
                break
            except BlockingIOError:
                if time.monotonic() - start > timeout_s:
                    raise TimeoutError("warehouse write lock timed out")
                time.sleep(file_lock.POLL_INTERVAL_S)
        fh.seek(0)
        fh.write(str(os.getpid()))
        fh.truncate()
        fh.flush()
        try:
            yield
        finally:
            file_lock.unlock(fh)


def _connect_once(read_only: bool) -> duckdb.DuckDBPyConnection:
    pkg = _pkg()
    db_path = Path(pkg.DB_PATH)
    if read_only:
        return pkg.duckdb.connect(str(db_path), read_only=True)
    if os.environ.get("DIME_IMPORTS_ONLY") == "1":
        raise PermissionError("The warehouse is read-only in imports-only mode.")
    if db_path.resolve() == pkg.CANONICAL_DB_PATH:
        raise PermissionError("canonical benchmark warehouse is immutable")
    con = pkg.duckdb.connect(str(db_path))
    con.execute(
        """CREATE TABLE IF NOT EXISTS fetch_log(
        dataset VARCHAR, season VARCHAR, entity VARCHAR,
        source VARCHAR, fetched_at VARCHAR, rows INTEGER)"""
    )
    return con


_LOCK_ERRORS = (duckdb.IOException, duckdb.ConnectionException)


def _connect_retries() -> int:
    return int(os.environ.get("DIME_CONNECT_RETRIES", "6"))


def _connect_backoff_s() -> float:
    return float(os.environ.get("DIME_CONNECT_BACKOFF_S", "0.2"))

_pool_state = threading.local()
_pool_lock = threading.Lock()
_pool_registry: list = []
_LOG = logging.getLogger(__name__)


def _close_pool_connection(con) -> None:
    try:
        con.close()
    except Exception as exc:
        _LOG.warning("warehouse pool connection close failed: %r", exc)


def _clear_table_cache(pkg) -> None:
    try:
        pkg.warehouse_tables_cache_clear()
    except Exception as exc:
        _LOG.warning("warehouse table cache clear failed: %r", exc)


class _PooledConnection:
    def __init__(self, real):
        self._real = real
        self._con = real

    def __getattr__(self, name):
        return getattr(self._real, name)

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        return False


def _pool_drop():
    entry = getattr(_pool_state, "entry", None)
    _pool_state.entry = None
    if entry is not None:
        with _pool_lock:
            try:
                _pool_registry.remove(entry[1])
            except ValueError:
                pass
        _close_pool_connection(entry[1])


def _pool_evict_all():
    pkg = _pkg()
    _clear_table_cache(pkg)
    with _pool_lock:
        cons = list(_pool_registry)
        del _pool_registry[:]
    for con in cons:
        _close_pool_connection(con)


def _pool_acquire():
    pkg = _pkg()
    entry = getattr(_pool_state, "entry", None)
    if entry is None:
        return None
    if entry[0] != (str(Path(pkg.DB_PATH).resolve()), True):
        _pool_drop()
        return None
    if pkg._warehouse_freshness_key(pkg.DB_PATH) != entry[2]:
        _pool_drop()
        _clear_table_cache(pkg)
        return None
    try:
        entry[1].execute("SELECT 1").fetchall()
    except Exception:
        _pool_drop()
        return None
    return _PooledConnection(entry[1])


def _pool_store(con):
    pkg = _pkg()
    freshness = pkg._warehouse_freshness_key(pkg.DB_PATH)
    if freshness is None:
        return con
    _pool_state.entry = ((str(Path(pkg.DB_PATH).resolve()), True), con, freshness)
    try:
        with _pool_lock:
            if con not in _pool_registry:
                _pool_registry.append(con)
    except Exception as exc:
        _LOG.warning("warehouse pool registration failed: %r", exc)
    return _PooledConnection(con)


def warehouse_pool_clear() -> None:
    _pool_drop()


def read_connect() -> duckdb.DuckDBPyConnection:
    return _pkg().connect(read_only=True)


def connect_to(path: Path | str, read_only: bool = True) -> duckdb.DuckDBPyConnection:
    pkg = _pkg()
    target = Path(path)
    if not read_only and os.environ.get("DIME_IMPORTS_ONLY") == "1" and target.resolve() == Path(pkg.DB_PATH).resolve():
        raise PermissionError("The warehouse is read-only in imports-only mode.")
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        return pkg.duckdb.connect(str(target), read_only=read_only)
    except _LOCK_ERRORS as exc:
        if not read_only:
            raise pkg.WriteConflictError(target) from exc
        raise


def snapshot_warehouse(dest: Path | str | None = None) -> Path:
    pkg = _pkg()
    if dest is None:
        dest = Path(tempfile.mkdtemp(prefix="dime-run-", dir="/tmp")) / "warehouse.duckdb"
    target = Path(dest)
    target.parent.mkdir(parents=True, exist_ok=True)
    with pkg.write_guard():
        con = pkg.connect(read_only=False)
        try:
            con.execute("CHECKPOINT")
        finally:
            con.close()
        shutil.copyfile(pkg.DB_PATH, target)
        wal_source = Path(str(pkg.DB_PATH) + ".wal")
        if wal_source.exists():
            shutil.copyfile(wal_source, Path(str(target) + ".wal"))
    return target


def connect(read_only: bool | None = None) -> duckdb.DuckDBPyConnection:
    pkg = _pkg()
    db_path = Path(pkg.DB_PATH)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if read_only is None:
        read_only = os.environ.get("DIME_IMPORTS_ONLY") == "1" or db_path.resolve() == pkg.CANONICAL_DB_PATH
    if not read_only:
        last_write: Exception | None = None
        for attempt in range(_connect_retries()):
            try:
                return pkg._connect_once(False)
            except _LOCK_ERRORS as exc:
                last_write = exc
                _pool_evict_all()
                if attempt + 1 < _connect_retries():
                    time.sleep(_connect_backoff_s() * (attempt + 1))
        raise pkg.WriteConflictError(db_path) from last_write
    if not db_path.exists():
        raise pkg._warehouse_absent_error(db_path)
    pooled = _pool_acquire()
    if pooled is not None:
        return pooled
    last: Exception | None = None
    for attempt in range(_connect_retries()):
        try:
            return _pool_store(pkg._connect_once(True))
        except _LOCK_ERRORS as exc:
            last = exc
            if isinstance(exc, duckdb.ConnectionException) and "different configuration" in str(exc):
                _pool_evict_all()
            time.sleep(_connect_backoff_s() * (2 ** attempt))
        except duckdb.BinderException as exc:
            if "already attached" not in str(exc):
                raise
            last = exc
            time.sleep(_connect_backoff_s() * (2 ** attempt))
    assert last is not None
    raise last


def state_connect() -> duckdb.DuckDBPyConnection:
    pkg = _pkg()
    state_path = Path(pkg.STATE_PATH)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    if state_path.resolve() == pkg.CANONICAL_DB_PATH:
        raise PermissionError("operational state cannot target canonical warehouse")
    deadline = time.monotonic() + _STATE_CONNECT_BUDGET_S
    attempt = 0
    while True:
        try:
            return pkg.duckdb.connect(str(state_path))
        except _STATE_RETRYABLE_ERRORS as exc:
            if isinstance(exc, duckdb.BinderException) and "already attached" not in str(exc):
                raise
            if time.monotonic() >= deadline:
                raise exc
            time.sleep(random.uniform(0.01, 0.05) * (1.3 ** min(attempt, 8)))
            attempt += 1


@contextmanager
def state_write_guard(timeout_s: float = 60.0):
    pkg = _pkg()
    Path(pkg.STATE_PATH).parent.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    with open(pkg.STATE_LOCK_PATH, "w") as fh:
        while True:
            try:
                file_lock.try_lock_exclusive(fh)
                break
            except BlockingIOError:
                if time.monotonic() - start > timeout_s:
                    raise TimeoutError("state write lock timed out")
                time.sleep(file_lock.POLL_INTERVAL_S)
        try:
            yield
        finally:
            file_lock.unlock(fh)


_CONNECT_RETRIES = 6
_CONNECT_BACKOFF_S = 0.2
_STATE_CONNECT_BUDGET_S = 8.0
_STATE_RETRYABLE_ERRORS = _LOCK_ERRORS + (duckdb.BinderException,)
