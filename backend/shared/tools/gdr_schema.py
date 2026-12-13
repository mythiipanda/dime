import hashlib
import json
import os
from typing import Any

from .league.sql_schema import _get_warehouse_schema


def schema_fingerprint_for_tables(tables: list[str]) -> dict[str, Any]:
    try:
        _present, columns = _get_warehouse_schema()
    except Exception:
        return {"ok": False}
    by_lower = {str(name).lower(): str(name) for name in columns}
    selected = {}
    missing = []
    for item in tables:
        name = str(item)
        canonical = name if name in columns else by_lower.get(name.lower())
        if canonical is None:
            missing.append(name)
            continue
        selected[canonical] = [
            {"name": column, **(spec if isinstance(spec, dict) else {"type": spec})}
            for column, spec in columns[canonical].items()
        ]
    if missing or not selected:
        return {"ok": False, "missing": sorted(missing)}
    canonical_json = json.dumps(selected, sort_keys=True, separators=(",", ":"), ensure_ascii=True, default=str)
    return {
        "ok": True,
        "fingerprint": hashlib.sha256(canonical_json.encode("utf-8")).hexdigest(),
        "tables": sorted(selected),
    }


def schema_identity_meta(tables: list[str]) -> dict[str, Any] | None:
    if os.environ.get("DIME_GDR_PILOT", "").strip().lower() not in ("1", "true", "yes"):
        return None
    identity = schema_fingerprint_for_tables(tables)
    if not identity.get("ok"):
        return None
    return {"fingerprint": identity["fingerprint"], "tables": identity["tables"]}
