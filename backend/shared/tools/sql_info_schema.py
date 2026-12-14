import re as _re
from contextlib import suppress as _suppress
from typing import Any

from ._core import warehouse_identity_meta
from .league import (
    RERUN_ROW_CAP,
    RERUN_TIMEOUT_S,
    _SQL_TABLES,
    _compact_type,
    _execute_with_timeout,
    _get_warehouse_schema,
    _validate_readonly_sql,
)
from .league.sql_schema import _limited_result_dicts
from .sql_error_hints import strip_duckdb_name_guesses

TOOL = "sql_exec"
TABLES = tuple(sorted(_SQL_TABLES))
SOURCE = "warehouse"


def _failure(query: str, message: str, recovery_hint: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "tool": TOOL,
        "ok": False,
        "rows": {},
        "meta": {"sql": query[:500]},
        "error": message,
    }
    if recovery_hint:
        out["recovery_hint"] = recovery_hint
    return out


def _schema_rows_for(table: str) -> list[dict[str, Any]] | None:
    try:
        _present, columns = _get_warehouse_schema()
    except Exception:
        columns = {}
    by_lower = {t.lower(): t for t in columns}
    real = by_lower.get(table.lower(), table)
    if real.lower() not in {t.lower() for t in TABLES}:
        return None
    try:
        from .league._helpers import _owned_connection
        with _owned_connection(None, read_only=True) as con:
            info = con.execute(f"PRAGMA table_info({real})").fetchall()
    except Exception:
        info = []
    if not info:
        return None
    catalog = columns.get(real, {})
    rows = []
    for r in info:
        row: dict[str, Any] = {"column_name": r[1], "column_type": _compact_type(str(r[2]))}
        meta = catalog.get(r[1], {})
        if meta.get("unit"):
            row["unit"] = meta["unit"]
        if meta.get("note"):
            row["note"] = meta["note"]
        rows.append(row)
    return rows


_INFO_SCHEMA_RE = _re.compile(r"information_schema", _re.I)
_INFO_COLUMNS_RE = _re.compile(r"\binformation_schema\s*\.\s*columns\b", _re.I)
_INFO_COLUMNS_TABLE = "dime_declared_columns"


def _rewrite_info_columns_query(query: str) -> str | None:
    stripped = query.strip().rstrip(";")
    rewritten_tree = None
    with _suppress(Exception):
        from sqlglot import exp as _sql_exp, parse_one as _parse_one
        tree = _parse_one(stripped, read="duckdb")
        replaced = False
        for table in tree.find_all(_sql_exp.Table):
            if table.name.lower() == "columns" and (table.db or "").lower() == "information_schema":
                table.set("this", _sql_exp.to_identifier(_INFO_COLUMNS_TABLE, quoted=False))
                table.set("db", None)
                table.set("catalog", None)
                replaced = True
        if replaced:
            rewritten_tree = tree.sql(dialect="duckdb")
    if rewritten_tree is not None:
        return rewritten_tree
    rewritten = _INFO_COLUMNS_RE.sub(_INFO_COLUMNS_TABLE, stripped)
    if rewritten != stripped:
        return rewritten
    return None


def _legacy_info_columns_result(query: str, scope: list[str]) -> dict[str, Any]:
    rows = []
    for table in scope:
        for row in _schema_rows_for(table) or []:
            rows.append({"table_name": table, **row})
    if not rows:
        return _failure(query, "no declared tables matched the query",
                        "warehouse_schema lists every declared table with columns, units and season notes.")
    cols = list(rows[0].keys())
    return {"tool": TOOL, "ok": True, "rows": rows, "columns": cols,
            "row_count": len(rows), "sql": query,
            "meta": {"source": SOURCE, "dataset": "warehouse",
                     **warehouse_identity_meta(),
                     "sql": query[:500], "tables": scope,
                     "result_type": "schema_listing",
                     "catalog_evaluation": "legacy_passthrough",
                     "coverage": f"information_schema is not queryable in the warehouse; answered from the declared schema catalog for {', '.join(scope[:6])} with types, units and notes."}}


def _declared_columns_frame() -> list[tuple[Any, ...]]:
    _present, catalog = _get_warehouse_schema()
    rows = []
    for table in TABLES:
        columns = catalog.get(table, {})
        for position, (name, spec) in enumerate(columns.items(), 1):
            column_type = spec.get("type") if isinstance(spec, dict) else str(spec)
            rows.append((
                "warehouse",
                "main",
                table,
                name,
                position,
                column_type,
                column_type,
                spec.get("unit") if isinstance(spec, dict) else None,
                spec.get("note") if isinstance(spec, dict) else None,
            ))
    return rows


def _evaluated_info_columns_result(query: str) -> dict[str, Any] | None:
    rewritten = _rewrite_info_columns_query(query)
    if rewritten is None:
        return None
    try:
        validated, _used = _validate_readonly_sql(rewritten, {_INFO_COLUMNS_TABLE})
    except ValueError as exc:
        return _failure(
            query,
            f"{exc}; sql: {query[:500]}",
            "information_schema.columns is evaluated as a bounded declared-schema view with table_catalog, table_schema, table_name, column_name, ordinal_position, data_type, column_type, unit and note; use warehouse_schema when a catalog query cannot be expressed.")
    try:
        frame = _declared_columns_frame()
    except Exception:
        return None
    if not frame:
        return _failure(query, "no declared tables matched the query",
                        "warehouse_schema lists every declared table with columns, units and season notes.")
    try:
        import duckdb
        con = duckdb.connect(":memory:")
    except Exception:
        return None
    try:
        import polars as pl
        catalog_frame = pl.DataFrame(frame, schema=[
            "table_catalog", "table_schema", "table_name", "column_name",
            "ordinal_position", "data_type", "column_type", "unit", "note",
        ], orient="row")
        con.execute("SET memory_limit='64MB'")
        con.execute("SET threads=1")
        con.register(_INFO_COLUMNS_TABLE, catalog_frame)
        names, raw_rows = _execute_with_timeout(con, validated, min(5.0, float(RERUN_TIMEOUT_S)))
    except Exception as exc:
        with _suppress(Exception):
            con.close()
        detail = strip_duckdb_name_guesses(str(exc) or type(exc).__name__)
        return _failure(
            query,
            f"declared schema catalog query failed: {detail}; sql: {query[:500]}",
            "Query information_schema.columns with standard catalog columns, or call warehouse_schema for the declared tables, columns, units and season notes.")
    with _suppress(Exception):
        con.close()
    rows, bytes_capped = _limited_result_dicts(names, raw_rows, RERUN_ROW_CAP)
    total_rows = len(raw_rows)
    row_capped = total_rows > RERUN_ROW_CAP
    meta: dict[str, Any] = {
        "source": SOURCE,
        "dataset": "warehouse",
        **warehouse_identity_meta(),
        "sql": query[:500],
        "tables": [],
        "result_type": "schema_listing",
        "catalog_evaluation": "declared_columns_sql",
        "row_cap": RERUN_ROW_CAP,
        "capped": row_capped or bytes_capped,
        "bytes_capped": bytes_capped,
        "completeness": "bytes_capped" if bytes_capped else "row_capped" if row_capped else "complete",
        "total_rows": total_rows,
        "catalog_scope": {
            "kind": "declared_information_schema_columns",
            "exhaustive_warehouse_inventory": False,
            "declared_table_count": len(TABLES),
            "negative_claim_scope": "Rows cover only Dime's declared silver tables; absence does not prove an undeclared warehouse object is absent.",
        },
        "coverage": "information_schema.columns evaluated over Dime's declared schema catalog with SQL projection, filtering, grouping, ordering and LIMIT intact; warehouse_schema carries the same catalog with units and season notes.",
    }
    if row_capped or bytes_capped:
        meta["truncation_note"] = (
            f"Schema catalog result truncated to {len(rows)} of {total_rows} rows by the result budget. "
            "Narrow with WHERE table_name/column_name predicates, project only needed columns, or use warehouse_schema for the complete declared catalog.")
    return {
        "tool": TOOL,
        "ok": True,
        "rows": rows,
        "columns": names,
        "row_count": len(rows),
        "sql": query,
        "meta": meta,
    }


def _info_schema_result(query: str) -> dict[str, Any] | None:
    if not _INFO_SCHEMA_RE.search(query):
        return None
    mentioned = [t for t in TABLES if _re.search(rf"\b{_re.escape(t)}\b", query, _re.I)]
    if "information_schema.tables" in query.lower() or (not mentioned and "columns" not in query.lower()):
        rows = [{"table_name": t} for t in TABLES]
        return {"tool": TOOL, "ok": True, "rows": rows,
                "columns": ["table_name"], "row_count": len(rows),
                "sql": query,
                "meta": {"source": SOURCE, "dataset": "warehouse",
                         **warehouse_identity_meta(),
                         "sql": query[:500], "tables": [],
                         "result_type": "schema_listing",
                         "coverage": "Declared silver table allowlist answered from the schema catalog (information_schema itself is not queryable); warehouse_schema carries columns, units and season notes per table."}}
    scope = mentioned or list(TABLES)
    evaluated = _evaluated_info_columns_result(query)
    if evaluated is not None:
        return evaluated
    return _legacy_info_columns_result(query, scope)

