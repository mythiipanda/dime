import json as _json
from pathlib import Path
from typing import Any

from .. import store as _store

_cache: dict[str, Any] = {"path": None, "mtime_ns": None, "doc": None}

_ENTITY_BUDGET_BYTES = 1024
_ENTITY_SAMPLE_LIMIT = 8
_ENTITY_VALUE_CHARS = 120
_ENTITY_SCALAR_TYPES = (str, int, float, bool, type(None))


def _compact_entity_provenance(provenance: dict[str, Any]) -> dict[str, Any]:
    entities = provenance.get("entities")
    if not isinstance(entities, list):
        return provenance
    try:
        entity_bytes = len(_json.dumps(entities, separators=(",", ":")))
    except (TypeError, ValueError):
        return provenance
    if entity_bytes <= _ENTITY_BUDGET_BYTES:
        return provenance
    sample = []
    for entity in entities[:_ENTITY_SAMPLE_LIMIT]:
        if not isinstance(entity, _ENTITY_SCALAR_TYPES):
            return provenance
        if isinstance(entity, str) and len(entity) > _ENTITY_VALUE_CHARS:
            return provenance
        sample.append(entity)
    compacted = dict(provenance)
    compacted.pop("entities", None)
    compacted["entity_sample"] = sample
    compacted["entity_count"] = len(entities)
    compacted["entities_omitted"] = len(entities) - len(sample)
    compacted["entity_provenance_shape"] = (
        "sampled source entity identifiers; query the warehouse table when exact entity membership is needed"
    )
    return compacted


def _compact_dictionary_entry(entry: Any) -> Any:
    if not isinstance(entry, dict):
        return entry
    provenance = entry.get("provenance")
    if not isinstance(provenance, dict):
        return entry
    compacted = _compact_entity_provenance(provenance)
    if compacted is provenance:
        return entry
    out = dict(entry)
    out["provenance"] = compacted
    return out


def dictionary_path() -> Path:
    return Path(_store.DB_PATH).parent / "data_dictionary.json"


def load_data_dictionary() -> dict[str, Any] | None:
    path = dictionary_path()
    try:
        mtime_ns = path.stat().st_mtime_ns
    except OSError:
        _cache.update({"path": None, "mtime_ns": None, "doc": None})
        return None
    if (_cache["path"] == path and _cache["mtime_ns"] == mtime_ns
            and _cache["doc"] is not None):
        return _cache["doc"]
    try:
        doc = _json.loads(path.read_text())
    except (OSError, ValueError):
        _cache.update({"path": None, "mtime_ns": None, "doc": None})
        return None
    if not isinstance(doc, dict) or not isinstance(doc.get("tables"), dict):
        _cache.update({"path": None, "mtime_ns": None, "doc": None})
        return None
    _cache.update({"path": path, "mtime_ns": mtime_ns, "doc": doc})
    return doc


def dictionary_for_tables(names: list[str]) -> dict[str, Any] | None:
    doc = load_data_dictionary()
    if doc is None:
        return None
    tables = doc["tables"]
    out = {name: _compact_dictionary_entry(tables[name]) for name in names if name in tables}
    if not out:
        return None
    return {
        "warehouse_sha256": doc.get("warehouse_sha256"),
        "generated_at": doc.get("generated_at"),
        "entries": out,
    }


def clear_data_dictionary_cache() -> None:
    _cache.update({"path": None, "mtime_ns": None, "doc": None})
