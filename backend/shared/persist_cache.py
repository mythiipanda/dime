import hashlib
import logging
import os
import pickle
import tempfile

_LOG = logging.getLogger(__name__)


def _cache_file(namespace: str, key_parts) -> str | None:
    try:
        raw = "|".join(str(part) for part in key_parts)
        key = hashlib.sha256(raw.encode()).hexdigest()[:24]
        return os.path.join(tempfile.gettempdir(), f"dime_{namespace}_{key}.pkl")
    except Exception:
        return None


def warehouse_freshness(con) -> tuple | None:
    try:
        from .store.schema import _connection_db_path
        path = _connection_db_path(con)
        if path is None:
            return None
        stat = os.stat(path)
        return (str(path), stat.st_mtime_ns, stat.st_size)
    except Exception:
        return None


def code_salt(module_file: str) -> tuple:
    try:
        stat = os.stat(module_file)
        return (str(module_file), stat.st_mtime_ns, stat.st_size)
    except Exception:
        return (str(module_file),)


def disk_read(namespace: str, key_parts):
    path = _cache_file(namespace, key_parts)
    if path is None:
        return None, None
    try:
        with open(path, "rb") as handle:
            return pickle.load(handle), path
    except Exception:
        return None, path


def disk_write(path: str | None, value) -> None:
    if path is None:
        return
    try:
        tmp = path + ".tmp"
        with open(tmp, "wb") as handle:
            pickle.dump(value, handle)
        os.replace(tmp, path)
    except Exception as exc:
        _LOG.debug("disk cache write failed for %s: %r", path, exc)
