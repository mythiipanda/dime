import json
import math
import re
from pathlib import Path

import duckdb

from shared import store
from shared.tools.league.sql_schema import (
    RERUN_ROW_CAP, SqlReadonlyError, _SQL_TABLES, _rerun_validated_page,
    _sql_execution_fields, _sql_validation_fields, _validate_readonly_sql,
)

_SOURCE = re.compile(r"\bsrc_[0-9a-f]{32}(?:_v[1-9][0-9]*)?\b", re.I)
_MAX_INPUT_BYTES = 2 * 1024 * 1024
_MAX_PAGE_BYTES = 65536


def _quote_identifier(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _add_source(con, name: str, source: dict):
    columns = source.get("columns")
    rows = source.get("rows")
    if (not isinstance(columns, list) or not 1 <= len(columns) <= 50
            or any(not isinstance(c, str) or not c or len(c) > 80 or "\x00" in c for c in columns)
            or len(set(c.lower() for c in columns)) != len(columns)
            or not isinstance(rows, list) or not 1 <= len(rows) <= 1000
            or len(columns) * len(rows) > 20000):
        raise ValueError("Invalid source table dimensions or column names.")
    for row in rows:
        if not isinstance(row, dict) or any(
                value is not None and not isinstance(value, (str, bool, int))
                and not (isinstance(value, float) and math.isfinite(value))
                for value in row.values()):
            raise ValueError("Invalid source table row.")
    fields = ", ".join(f"unnest(?) AS {_quote_identifier(c)}" for c in columns)
    values = [[row.get(c) for row in rows] for c in columns]
    con.execute(f"CREATE TEMP TABLE {_quote_identifier(name)} AS SELECT {fields}", values)


def _prepare_connection(con, warehouse_tables, snapshots):
    if warehouse_tables:
        path = Path(store.DB_PATH)
        if not path.is_file():
            raise ValueError("The requested warehouse tables are unavailable.")
        literal = str(path.resolve()).replace("'", "''")
        con.execute(f"ATTACH '{literal}' AS warehouse (READ_ONLY)")
    con.execute("SET enable_external_access=false")
    con.execute("SET lock_configuration=true")
    for table in warehouse_tables:
        key = _quote_identifier(table)
        con.execute(f"CREATE TEMP VIEW {key} AS SELECT * FROM warehouse.main.{key}")
    for name, source in snapshots.items():
        _add_source(con, name, source)
    con.execute("BEGIN TRANSACTION READ ONLY")


def query_sources(sql: str, offset: int, limit: int, snapshots: dict | None) -> dict:
    failure = {"tool": "rerun_sql", "ok": False}
    try:
        if not sql.strip() or len(sql) > 8000:
            raise ValueError("Provide a query of up to 8,000 characters.")
        if (offset, limit) == (-1, 0):
            offset, limit = 0, RERUN_ROW_CAP
        if not 0 <= offset <= 1_000_000 or not 1 <= limit <= RERUN_ROW_CAP:
            raise ValueError("Invalid pagination bounds.")
        candidates = {name.lower() for name in _SOURCE.findall(sql)}
        sql, tables = _validate_readonly_sql(sql, set(_SQL_TABLES) | candidates)
        sources = candidates.intersection(tables)
        if len(sources) > 4:
            raise ValueError("Use at most four imported tables per query.")
        if snapshots is None:
            return {"ok": True, "source_tables": sorted(sources)}
        if not sources or set(snapshots) != sources or not all(isinstance(s, dict) for s in snapshots.values()):
            raise ValueError("The requested source tables are unavailable.")
        if len(json.dumps(snapshots, ensure_ascii=False, separators=(",", ":")).encode()) > _MAX_INPUT_BYTES:
            raise ValueError("Select fewer or smaller imported tables.")
        config = {"threads": 1, "memory_limit": "128MB", "max_temp_directory_size": "0B",
                  "python_enable_replacements": False, "autoload_known_extensions": False,
                  "autoinstall_known_extensions": False}
        with duckdb.connect(":memory:", config=config) as con:
            _prepare_connection(con, set(tables) - sources, snapshots)
            statements = con.extract_statements(sql)
            if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
                raise SqlReadonlyError("Only a single SELECT or WITH query is allowed.")
            result = _rerun_validated_page(con, sql, tables, offset, limit)
        if result["ok"]:
            if len(result["columns"]) > 60 or len(json.dumps(result, default=str).encode()) > _MAX_PAGE_BYTES:
                raise ValueError("The result is too wide. Select fewer columns or shorten long values.")
            result["returned_rows"] = len(result["rows"])
        return result
    except ValueError as exc:
        return {**failure, **_sql_validation_fields(exc)}
    except duckdb.Error as exc:
        return {**failure, **_sql_execution_fields(exc)}
