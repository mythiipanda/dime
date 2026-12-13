import os as _os
import re as _re
from typing import Any

from langchain_core.tools import tool

from ._core import warehouse_identity_meta
from .count_evidence import count_evidence_meta
from .league import (
    RERUN_ROW_CAP,
    RERUN_TIMEOUT_S,
    _SQL_TABLES,
    _compact_type,
    _get_warehouse_schema,
    rerun_sql,
)
from .season_semantics import annotate_result, annotate_schema, decode_season_value, table_has_declared_season_columns
from .sql_error_hints import ranked_name_matches, strip_duckdb_name_guesses
from .scope_evidence import scope_evidence_meta
from .gdr_schema import schema_identity_meta

TOOL = "sql_exec"
TABLES = tuple(sorted(_SQL_TABLES))
SOURCE = "warehouse"
MAX_SQL_CHARS = 32000

_MISSING_COL = _re.compile(
    r"(?:referenced column|does not have a column named|column)\s+\"?([A-Za-z_][\w.]*)\"?",
    _re.IGNORECASE)
_FUNC_MISMATCH = _re.compile(
    r"no function matches the given name and argument types\s+'?([a-z_]+)",
    _re.IGNORECASE)


_TABLE_GUIDANCE = {
    "silver_hist_shots": (
        "silver_hist_shots has no zone columns and no shot-zone flags; "
        "zone-level analysis belongs in get_shot_zones/get_team_shot_zones/"
        "search_shots, which compute zones from coordinates server-side. "
        "Here, locations are x_legacy/y_legacy (feet) plus shot_distance; "
        "season is an INT end-year (2024), string seasons live in _season."
    ),
}


def _binder_hint(query: str, error: str) -> str:
    generic = ("Call warehouse_schema to verify exact table names, "
               "column names, and season encodings.")
    error = error or ""
    missing = _MISSING_COL.search(error)
    func = _FUNC_MISMATCH.search(error)
    try:
        _present, columns = _get_warehouse_schema()
    except Exception:
        columns = {}
    referenced = [
        t for t in columns
        if _re.search(rf"\b{_re.escape(t)}\b", query, _re.IGNORECASE)]
    if not missing and not func:
        notes = [_TABLE_GUIDANCE[str(t).lower()] for t in referenced
                 if str(t).lower() in _TABLE_GUIDANCE]
        if notes:
            return " ".join(notes + [generic])
        return generic
    hints = []
    if missing:
        name = missing.group(1).split(".")[-1]
        candidates = [c for t in referenced for c in columns.get(t, {})]
        close = ranked_name_matches(name, candidates, limit=3)
        hint = f"Column '{name}' was not found."
        if close:
            exact_names = [f"{referenced[0]}.{column}" if len(referenced) == 1 else column for column in close]
            hint += f" Did you mean: {', '.join(exact_names)}?"
        hints.append(hint)
    if func:
        hints.append(
            f"'{func.group(1)}' has no overload for the argument type "
            "passed; CAST the column to a numeric type "
            "(e.g. CAST(x AS DOUBLE)) or check its type first.")
    if referenced:
        hints.append(
            "Rewrite against the exact column names of "
            + ", ".join(str(t) for t in referenced[:3])
            + "; use warehouse_schema for units and notes.")
    else:
        hints.append(generic)
    for t in referenced:
        note = _TABLE_GUIDANCE.get(str(t).lower())
        if note:
            hints.append(note)
    return " ".join(hints)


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

_INTROSPECT_RE = _re.compile(
    r"information_schema|warehouse_schema\s*\(|\bDESCRIBE\b|\bSHOW\b|\bEXPLAIN\b|\bPRAGMA\b",
    _re.I)
_NON_SELECT_RE = _re.compile(r"only SELECT/WITH queries are allowed", _re.I)
_UNKNOWN_TABLES_RE = _re.compile(r"unknown or unavailable tables", _re.I)
_GENERIC_HINT = "Call warehouse_schema to verify exact table names, column names, and season encodings."


def _refusal_hint(query: str, error: str) -> str:
    if _NON_SELECT_RE.search(error):
        return ("sql_exec runs one SELECT or WITH statement over declared silver "
                "tables. DESCRIBE, SHOW TABLES, EXPLAIN and PRAGMA are refused; "
                "call warehouse_schema for table and column listings.")
    if _UNKNOWN_TABLES_RE.search(error):
        if _INTROSPECT_RE.search(query):
            return ("information_schema and catalog functions are not in the "
                    "declared table set; call warehouse_schema for the exact "
                    "table and column names instead.")
        names = _re.findall(r"[A-Za-z_][\w.]*", error.partition(":")[2]) if ":" in error else []
        try:
            _present, catalog = _get_warehouse_schema()
        except Exception:
            catalog = {}
        declared = [table for table in TABLES if table in catalog]
        mapped = []
        for name in names[:6]:
            close = ranked_name_matches(name.rsplit(".", 1)[-1], declared, limit=2)
            if close:
                mapped.append(f"{name} -> {', '.join(close)}")
        if mapped:
            return ("Every table in the query must come from the declared "
                    "silver set. Closest declared tables: "
                    + "; ".join(mapped)
                    + ". Rewrite against these names; warehouse_schema lists "
                    "the full set with columns.")
        return ("Every table in the query must come from the declared silver "
                "set; call warehouse_schema for the exact names rather than "
                "guessing schema-qualified variants.")
    return _GENERIC_HINT


_LEADING_LINE_COMMENT = _re.compile(r"\s*--[^\n]*(?:\n|$)")
_LEADING_BLOCK_COMMENT = _re.compile(r"\s*/\*.*?\*/", _re.S)
_DESCRIBE_RE = _re.compile(r"(?i)^\s*describe\s+(?:table\s+)?([A-Za-z_][\w]*)\s*;?\s*$")
_SHOW_COLUMNS_RE = _re.compile(r"(?i)^\s*show\s+columns\s+(?:from|in)\s+([A-Za-z_][\w]*)\s*;?\s*$")
_SHOW_TABLES_RE = _re.compile(r"(?i)^\s*show\s+tables\s*;?\s*$")


def _strip_leading_comments(sql: str) -> str:
    out = sql
    while True:
        m = _LEADING_LINE_COMMENT.match(out) or _LEADING_BLOCK_COMMENT.match(out)
        if not m:
            return out.strip()
        out = out[m.end():]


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
                     "coverage": f"information_schema is not queryable in the warehouse; answered from the declared schema catalog for {', '.join(scope[:6])} with types, units and notes."}}


def _introspection_result(query: str) -> dict[str, Any] | None:
    if _SHOW_TABLES_RE.match(query):
        rows = [{"table_name": t} for t in TABLES]
        return {"tool": TOOL, "ok": True, "rows": rows,
                "columns": ["table_name"], "row_count": len(rows),
                "sql": query,
                "meta": {"source": SOURCE, "dataset": "warehouse",
                         **warehouse_identity_meta(),
                         "sql": query[:500], "tables": [],
                         "result_type": "schema_listing",
                         "coverage": "Declared silver table allowlist; warehouse_schema carries columns, units and season notes per table."}}
    m = _DESCRIBE_RE.match(query) or _SHOW_COLUMNS_RE.match(query)
    if not m:
        return None
    table = m.group(1)
    rows = _schema_rows_for(table)
    if rows is None:
        try:
            _present, catalog = _get_warehouse_schema()
        except Exception:
            catalog = {}
        declared = [name for name in TABLES if name in catalog]
        close = ranked_name_matches(table, declared, limit=3)
        hint = ("Closest declared tables: " + ", ".join(close) + ". "
                if close else "") + "warehouse_schema lists every declared table with columns, units and season notes."
        return _failure(query, f"unknown or unavailable table for introspection: {table}", hint)
    cols = list(rows[0].keys()) if rows else ["column_name", "column_type"]
    return {"tool": TOOL, "ok": True, "rows": rows, "columns": cols,
            "row_count": len(rows), "sql": query,
            "meta": {"source": SOURCE, "dataset": "warehouse",
                     **warehouse_identity_meta(),
                     "sql": query[:500], "tables": [table],
                     "result_type": "schema_listing",
                     "coverage": f"Declared columns on {table} with types, units and notes from the warehouse schema catalog."}}


def _mentioned_table_schema(query: str) -> dict[str, str]:
    try:
        _, columns = _get_warehouse_schema()
    except Exception:
        return {}
    out: dict[str, str] = {}
    for name in TABLES:
        if name not in columns:
            continue
        if not _re.search(rf"\b{_re.escape(name)}\b", query, _re.I):
            continue
        cols = columns.get(name, {})
        parts = []
        for col, spec in list(cols.items())[:80]:
            if isinstance(spec, dict):
                piece = f"{col} {spec.get('type', '')}".rstrip()
                if spec.get("unit"):
                    piece += f" ({spec['unit']})"
                if spec.get("note"):
                    piece += f" — {spec['note'].replace(',', ';')}"
                parts.append(piece)
            else:
                parts.append(f"{col} {spec}")
        out[name] = ", ".join(parts)
        if len(out) >= 3:
            break
    return out


def _column_types_for_query(query: str) -> dict[str, str]:
    try:
        _present, columns = _get_warehouse_schema()
    except Exception:
        return {}
    mentioned = [t for t in columns
                 if _re.search(rf"\b{_re.escape(t)}\b", query, _re.IGNORECASE)]
    scope = mentioned or list(columns)
    types: dict[str, str] = {}
    conflicts: set[str] = set()
    for table in scope:
        for col, spec in columns.get(table, {}).items():
            ty = str(spec.get("type", "") if isinstance(spec, dict) else spec).upper()
            key = col.upper()
            if key in types and types[key] != ty:
                conflicts.add(key)
            else:
                types[key] = ty
    for key in conflicts:
        types.pop(key, None)
    return types


_NUMERIC_TYPE_PARTS = ("INT", "DOUBLE", "FLOAT", "DECIMAL", "NUMERIC", "REAL", "HUGEINT")


def _rewrite_like_on_numeric(query: str) -> tuple[str, list[str]]:
    try:
        import sqlglot
        from sqlglot import exp
    except Exception:
        return query, []
    try:
        statements = sqlglot.parse(query, read="duckdb")
    except Exception:
        return query, []
    if len(statements) != 1 or statements[0] is None:
        return query, []
    types = _column_types_for_query(query)
    if not types:
        return query, []
    rewritten: list[str] = []
    tree = statements[0]
    for node in list(tree.find_all(exp.Like, exp.ILike)):
        left = node.this
        if not isinstance(left, exp.Column):
            continue
        if isinstance(left.parent, exp.Cast):
            continue
        key = (left.name or "").upper()
        ty = types.get(key)
        if not ty or not any(part in ty for part in _NUMERIC_TYPE_PARTS):
            continue
        cast = exp.Cast(this=left.copy(), to=exp.DataType.build("VARCHAR"))
        node.this.replace(cast)
        rewritten.append(left.name)
    if not rewritten:
        return query, []
    return tree.sql(dialect="duckdb"), rewritten


_SEASONISH_COLS = {"season", "_season", "season_id"}
_LABEL_LIT_RE = _re.compile(r"^(\d{4})-(\d{2})$")


def _label_end_year(label: str) -> int | None:
    m = _LABEL_LIT_RE.match(str(label).strip())
    if not m:
        return None
    start = int(m.group(1))
    if int(m.group(2)) != (start + 1) % 100:
        return None
    return start + 1


def _end_year_label(year: int) -> str | None:
    if year < 1900 or year > 2100:
        return None
    start = year - 1
    return f"{start}-{year % 100:02d}"


def _rewrite_season_comparisons(query: str) -> tuple[str, list[str]]:
    try:
        import sqlglot
        from sqlglot import exp
    except Exception:
        return query, []
    try:
        statements = sqlglot.parse(query, read="duckdb")
    except Exception:
        return query, []
    if len(statements) != 1 or statements[0] is None:
        return query, []
    types = _column_types_for_query(query)
    if not types:
        return query, []
    tree = statements[0]
    rewritten: list[str] = []

    def flip_literal(lit: "exp.Expression", coltype: str) -> bool:
        is_numeric_col = any(part in coltype for part in _NUMERIC_TYPE_PARTS)
        if isinstance(lit, exp.Literal) and lit.is_string and is_numeric_col:
            end_year = _label_end_year(lit.this)
            if end_year is None:
                return False
            lit.replace(exp.Literal.number(str(end_year)))
            return True
        if isinstance(lit, exp.Literal) and not lit.is_string and not is_numeric_col:
            try:
                year = int(lit.this)
            except (TypeError, ValueError):
                return False
            label = _end_year_label(year)
            if label is None:
                return False
            lit.replace(exp.Literal.string(label))
            return True
        return False

    def seasonish_column(node: "exp.Expression") -> tuple[str, str] | None:
        if not isinstance(node, exp.Column):
            return None
        name = (node.name or "").lower()
        if name not in _SEASONISH_COLS:
            return None
        ty = types.get((node.name or "").upper())
        if not ty:
            return None
        return name, ty

    for eq in list(tree.find_all(exp.EQ, exp.NEQ)):
        pair = (seasonish_column(eq.this), seasonish_column(eq.expression))
        for col_side, lit_side in ((eq.this, eq.expression), (eq.expression, eq.this)):
            info = seasonish_column(col_side)
            if info is None:
                continue
            if flip_literal(lit_side, info[1]):
                rewritten.append(info[0] + ('!= ' if isinstance(eq, exp.NEQ) else ''))
                break
        del pair
    for inclause in list(tree.find_all(exp.In)):
        info = seasonish_column(inclause.this)
        if info is None:
            continue
        flipped = [flip_literal(e, info[1]) for e in inclause.expressions]
        if any(flipped):
            rewritten.append(f"{info[0]}=in-list")
    if not rewritten:
        return query, []
    return tree.sql(dialect="duckdb"), rewritten


def _rewrite_mmss_casts(query: str) -> tuple[str, list[str]]:
    try:
        import sqlglot
        from sqlglot import exp
    except Exception:
        return query, []
    try:
        statements = sqlglot.parse(query, read="duckdb")
    except Exception:
        return query, []
    if len(statements) != 1 or statements[0] is None:
        return query, []
    types = _column_types_for_query(query)
    if not types:
        return query, []
    tree = statements[0]
    rewritten: list[str] = []
    numeric_targets = set()
    for member in exp.DataType.Type:
        if member.name in ("INT", "BIGINT", "SMALLINT", "TINYINT", "HUGEINT",
                           "DOUBLE", "FLOAT", "REAL", "DECIMAL"):
            numeric_targets.add(member)
    for cast in list(tree.find_all(exp.Cast)):
        inner = cast.this
        if not isinstance(inner, exp.Column):
            continue
        if (inner.name or "").lower() != "minutes":
            continue
        ty = types.get((inner.name or "").upper())
        if not ty or "CHAR" not in ty and "TEXT" not in ty and "STRING" not in ty:
            continue
        target = cast.args.get("to")
        if not isinstance(target, exp.DataType) or target.this not in numeric_targets:
            continue
        col_sql = inner.sql(dialect="duckdb")
        mm = (f"CAST(NULLIF(SPLIT_PART({col_sql}, ':', 1), '') AS DOUBLE) "
              f"+ CAST(NULLIF(SPLIT_PART({col_sql}, ':', 2), '') AS DOUBLE) / 60")
        cast.replace(sqlglot.parse_one(mm, read="duckdb"))
        rewritten.append("minutes")
    if not rewritten:
        return query, []
    return tree.sql(dialect="duckdb"), rewritten


_TABLE_ERROR_RE = _re.compile(r"(?:no such table|table with name)\s*[:=]?\s*[`\"]?([A-Za-z0-9_]+)", _re.I)
_COLUMN_ERROR_RE = _re.compile(r"(?:does not have a column|no such column|column)\s*(?:named\s+|called\s+)?[`\"]?([A-Za-z0-9_]+)", _re.I)
def _error_suggestions(query: str, error: str) -> list[str]:
    try:
        _, columns = _get_warehouse_schema()
    except Exception:
        return []
    declared_tables = [name for name in TABLES if name in columns]
    table_match = _TABLE_ERROR_RE.search(error)
    if table_match:
        return ranked_name_matches(table_match.group(1), declared_tables, limit=3)
    column_match = _COLUMN_ERROR_RE.search(error)
    if not column_match:
        return []
    token = column_match.group(1)
    mentioned = [name for name in declared_tables if _re.search(rf"\b{_re.escape(name)}\b", query, _re.I)]
    scope = mentioned or declared_tables
    names = sorted({column for name in scope for column in columns.get(name, {})})
    matches = ranked_name_matches(token, names, limit=3)
    if len(mentioned) == 1 and mentioned[0] in columns:
        return [f"{mentioned[0]}.{name}" for name in matches]
    return matches


def _casefolded_mapping_value(mapping: Any, wanted: str) -> Any:
    if not isinstance(mapping, dict):
        return None
    folded = wanted.casefold()
    for key, value in mapping.items():
        if str(key).casefold() == folded:
            return value
    return None


def _table_season_encodings(schema: dict[str, Any], table: str) -> dict[str, tuple[str, str]]:
    tables = schema.get("tables") if isinstance(schema, dict) else None
    table_schema = _casefolded_mapping_value(tables, table)
    if not isinstance(table_schema, dict):
        return {}
    encodings: dict[str, tuple[str, str]] = {}
    for column, metadata in table_schema.items():
        if not isinstance(metadata, dict):
            continue
        semantics = metadata.get("season_semantics")
        if not isinstance(semantics, dict):
            continue
        encoding = semantics.get("encoding")
        if isinstance(encoding, str) and encoding:
            encodings[str(column).casefold()] = (str(column), encoding)
    return encodings


def _table_has_column(schema: dict[str, Any], table: str, column: str) -> bool:
    tables = schema.get("tables") if isinstance(schema, dict) else None
    table_schema = _casefolded_mapping_value(tables, table)
    if not isinstance(table_schema, dict):
        return False
    wanted = column.casefold()
    return any(str(name).casefold() == wanted for name in table_schema)


def _certify_uniform_season_with_reason(
    scope: dict[str, Any],
    schema: dict[str, Any],
    tables: list[str],
) -> tuple[dict[str, Any] | None, str]:
    if any(str(table).lower() == "silver_cap_room" for table in tables):
        return None, "cap_room_lineage_unsupported"
    lineage = scope.get("season_lineage")
    if not isinstance(lineage, dict):
        return None, "missing_lineage"
    if lineage.get("status") != "traced":
        reason = lineage.get("reason")
        return None, str(reason or "uncertain_lineage")
    if lineage.get("unscoped_rows") is True:
        return None, "unscoped_row_lineage"
    sources = lineage.get("sources")
    constraints = lineage.get("constraints")
    if not isinstance(sources, list) or not isinstance(constraints, list):
        return None, "malformed_lineage"
    if not sources:
        return None, "no_source_lineage"
    if len(sources) > 64 or len(constraints) > 64:
        return None, "lineage_cap"
    source_tables = {
        source.get("id"): source.get("table")
        for source in sources if isinstance(source, dict)
    }
    deferred = lineage.get("deferred_constraints") or []
    if not isinstance(deferred, list):
        return None, "malformed_deferred_constraint"
    for item in deferred:
        if not isinstance(item, dict) or not isinstance(item.get("column"), str):
            return None, "malformed_deferred_constraint"
        refs = item.get("refs")
        if not isinstance(refs, list) or not refs:
            return None, "unresolved_season_constraint"
        valid: list[dict[str, Any]] = []
        for ref in refs:
            if not isinstance(ref, dict) or not isinstance(ref.get("source"), str) or not isinstance(ref.get("column"), str):
                return None, "malformed_deferred_constraint"
            table = source_tables.get(ref["source"])
            if isinstance(table, str) and _table_has_column(schema, table, item["column"]):
                valid.append(ref)
        if len(valid) != 1:
            return None, "ambiguous_unqualified_column" if valid else "unresolved_season_constraint"
        target = valid[0]
        table = source_tables.get(target["source"])
        resolved_constraint = {
            "clause": item.get("clause"),
            "operator": item.get("operator"),
            "table": table,
            "column": target["column"],
            "literal": item.get("literal"),
            "source": target["source"],
        }
        constraints.append(resolved_constraint)
        public_constraint = {key: value for key, value in resolved_constraint.items() if key != "source"}
        public_constraints = scope.setdefault("season_constraints", [])
        if isinstance(public_constraints, list) and public_constraint not in public_constraints:
            public_constraints.append(public_constraint)
    lineage.pop("deferred_constraints", None)
    by_source: dict[str, list[dict[str, Any]]] = {}
    for item in constraints:
        if not isinstance(item, dict) or not isinstance(item.get("source"), str):
            return None, "malformed_lineage_constraint"
        by_source.setdefault(item["source"], []).append(item)
    decoded_first: tuple[dict[str, Any], str, str] | None = None
    decoded_count = 0
    labels: list[str] = []
    carrier_sources: set[str] = set()
    for source in sources:
        if not isinstance(source, dict):
            return None, "malformed_lineage_source"
        source_id = source.get("id")
        table = source.get("table")
        if not isinstance(source_id, str) or not isinstance(table, str) or not table:
            return None, "malformed_lineage_source"
        encodings = _table_season_encodings(schema, table)
        if not encodings:
            if table_has_declared_season_columns(table):
                return None, "missing_season_schema"
            continue
        entries = by_source.get(source_id, [])
        if not entries:
            return None, f"unconstrained_source:{table}"
        if len(entries) > 8:
            return None, "constraint_cap"
        source_labels: set[str] = set()
        for item in entries:
            column = item.get("column")
            operator = item.get("operator")
            if not isinstance(column, str) or operator not in {"eq", "in_single"}:
                return None, "unsupported_constraint_operator"
            if str(item.get("table") or "").casefold() != table.casefold():
                return None, "constraint_table_mismatch"
            encoded = encodings.get(column.casefold())
            if encoded is None:
                return None, "unknown_season_encoding"
            encoding = encoded[1]
            if encoding not in {"canonical_label", "end_year_numeric", "nba_season_id_start_year"}:
                return None, "unknown_season_encoding"
            label = decode_season_value(encoding, item.get("literal"))
            if label is None:
                return None, "undecodable_season_literal"
            source_labels.add(label)
            decoded_count += 1
            if decoded_first is None:
                decoded_first = (item, encoding, label)
        if len(source_labels) != 1:
            return None, "contradictory_source_seasons"
        labels.append(next(iter(source_labels)))
        carrier_sources.add(source_id)
    if decoded_first is None or not labels:
        return None, "no_season_bearing_source"
    if len(set(labels)) != 1:
        return None, "mixed_source_seasons"
    row_lineage = lineage.get("row_lineage")
    if not isinstance(row_lineage, list) or not row_lineage:
        return None, "missing_row_lineage"
    for row in row_lineage:
        if not isinstance(row, list) or not all(isinstance(source_id, str) for source_id in row):
            return None, "malformed_row_lineage"
        if not any(source_id in carrier_sources for source_id in row):
            return None, "seasonless_row_lineage"
    first, encoding, label = decoded_first
    certified = {
        "season_label": label,
        "basis": "enforced_sql_filter",
        "table": str(first.get("table") or ""),
        "column": str(first["column"]),
        "encoding": encoding,
        "operator": str(first["operator"]),
    }
    if decoded_count > 1:
        certified["constraint_count"] = decoded_count
    return certified, "certified"


def _certify_uniform_season(
    scope: dict[str, Any],
    schema: dict[str, Any],
    tables: list[str],
) -> dict[str, Any] | None:
    return _certify_uniform_season_with_reason(scope, schema, tables)[0]


def _certify_output_column_lineage(
    lineage: dict[str, Any],
    schema: dict[str, Any],
    result_columns: list[Any],
) -> None:
    output_columns = lineage.get("output_columns")
    if not isinstance(output_columns, list):
        return
    actual = {str(column).casefold() for column in result_columns if isinstance(column, str)}
    output_columns[:] = [
        item for item in output_columns
        if not isinstance(item, dict) or item.get("wildcard") is not True
        or str(item.get("column") or "").casefold() in actual
    ]
    sources = lineage.get("sources")
    source_tables = {
        source.get("id"): source.get("table")
        for source in sources if isinstance(source, dict)
    } if isinstance(sources, list) else {}
    decodable = {"canonical_label", "end_year_numeric", "nba_season_id_start_year"}
    for item in output_columns:
        if not isinstance(item, dict):
            continue
        if item.get("status") != "direct":
            item["status"] = "unknown"
            if not isinstance(item.get("reason"), str):
                item["reason"] = "expression_output_lineage_unknown"
            continue
        refs = item.get("refs")
        if not isinstance(refs, list) or not refs or len(refs) > 8:
            item["status"] = "unknown"
            item["reason"] = "output_column_ref_cap"
            continue
        encodings: set[str] = set()
        first_table = None
        first_column = None
        uncertain = None
        for ref in refs:
            if not isinstance(ref, dict):
                uncertain = "malformed_output_column_ref"
                break
            table = source_tables.get(ref.get("source"))
            column = ref.get("column")
            if not isinstance(table, str) or not isinstance(column, str):
                uncertain = "malformed_output_column_ref"
                break
            encoded = _table_season_encodings(schema, table).get(column.casefold())
            if encoded is None or encoded[1] not in decodable:
                uncertain = "unknown_season_encoding"
                break
            encodings.add(encoded[1])
            if first_table is None:
                first_table = table
                first_column = encoded[0]
        if uncertain is not None or len(encodings) != 1:
            item["status"] = "unknown"
            item["reason"] = uncertain or "mixed_output_column_encodings"
            continue
        item["status"] = "certified"
        item["table"] = first_table
        item["source_column"] = first_column
        item["encoding"] = next(iter(encodings))

@tool("sql_exec", description="Run one agent-written read-only analytical query over the warehouse.\n\nSingle SELECT or WITH over the declared silver tables — writes, stacked statements and undeclared tables are refused before execution. DESCRIBE <table>, SHOW COLUMNS, SHOW TABLES and information_schema queries answer from the schema catalog with column types, units and season notes. Results cap at 200 rows, 30s timeout; a valid 0-row query returns ok=True, rows=[], row_count=0, meta.empty_observation=True (unless DIME_STRICT_NONEMPTY_SQL=1). Name the primary numeric column for what it measures (a percentage answers as TS_PCT, a count as `n`) — the aliased column is what a citation binds to.\n\nColumn casing: silver_hist_* tables are lowercase snake_case; the rest follow raw feed casing (silver_salaries PLAYER_NAME/TEAM, silver_lineups GROUP_ID/TEAM_ABBREVIATION, silver_boxscores camelCase teamTricode/firstName/familyName, minutes 'MM:SS' text). Invented or wrong-case columns are the most common first-query failure — when unsure run DESCRIBE <table> instead of guessing. Named traps: silver_hist_player_seasons carries season (int end-year) + _season (label), no season_type column; silver_hist_shots records makes in shot_result ('Made'/'Missed') — no shot_made_flag exists — seasons in season_type_id int (2 regular, 4 playoffs); silver_hist_possessions keys teams by offense_team_id/defense_team_id, players as ids in off_player_1..5, count_as_possession text 'true'; silver_lineups multiplexes groupings in GROUP_SET — always filter it.\n\nHot table shapes — query directly instead of probing:\nsilver_hist_lineups (lowercase): season int end-year + season_type, group_set (required filter), group_id/group_name, team_abbreviation, gp, min, off_rating/def_rating/net_rating, efg_pct, ts_pct, pace, pie, ast_pct, reb_pct, fgm/fga/fg_pct family, per-stat _rank columns.\nsilver_boxscores (camelCase): GAME_ID, PLAYER_ID, teamTricode, firstName/familyName, minutes 'MM:SS' text, fieldGoalsMade/fieldGoalsAttempted/fieldGoalsPercentage, threePointers*, freeThrows*, reboundsOffensive/reboundsDefensive/reboundsTotal, assists, remaining counting stats.\nsilver_hist_shots (lowercase): game_id, season int, period, clock, person_id, player_name, action_type, sub_type, shot_result, shot_value, shot_distance, x_legacy/y_legacy, season_type_id (2 regular, 4 playoffs).\nsilver_hist_gamelogs (lowercase): season int + season_type, game_id, game_date, matchup, wl, min, fgm/fga/fg_pct, fg3m/fg3a/fg3_pct, ftm/fta/ft_pct, oreb/dreb/reb, ast, stl, blk, tov, pf, pts, plus_minus.\nsilver_hist_possessions (lowercase): game_id, period, offense_team_id/defense_team_id, points, start/end_seconds_remaining, count_as_possession text 'true', off_player_1..5 / def_player_1..5 ids, fg2m/fg2a, fg3m/fg3a, ftm/fta, oreb/dreb/tov.\n\nEvery ok result carries meta.basis and meta.profile. For contributor counts of an expression such as AVG, or distinct-value counts, add COUNT(metric) or COUNT(DISTINCT x) columns to the query.")
async def sql_exec(sql: str) -> dict[str, Any]:
    query = (sql or "").strip()
    if not query:
        return _failure(
            query,
            "sql_exec: sql is required; pass one SELECT or WITH statement",
            "Pass a single SELECT or WITH query; inspect tables with warehouse_schema.",
        )
    if len(query) > MAX_SQL_CHARS:
        return _failure(
            query,
            f"sql_exec: sql is {len(query)} chars, over the {MAX_SQL_CHARS} cap",
        )
    query = _strip_leading_comments(query)
    info_schema = _info_schema_result(query)
    if info_schema is not None:
        return info_schema
    introspected = _introspection_result(query)
    if introspected is not None:
        return introspected
    rewritten_query, like_casts = _rewrite_like_on_numeric(query)
    rewritten_query, season_flips = _rewrite_season_comparisons(rewritten_query)
    rewritten_query, mmss_casts = _rewrite_mmss_casts(rewritten_query)
    execution_query = rewritten_query
    out = await rerun_sql(execution_query)
    if not out.get("ok") and rewritten_query != query:
        execution_query = query
        out = await rerun_sql(execution_query)
        like_casts = []
        season_flips = []
        mmss_casts = []
    if not out.get("ok"):
        err = str(out.get("error", ""))
        hint = _refusal_hint(query, err)
        if hint == _GENERIC_HINT:
            hint = _binder_hint(query, err)
        matches = [match for match in _error_suggestions(query, err) if match not in hint]
        if matches:
            hint += " Closest declared matches: " + ", ".join(matches) + "."
        failed = _failure(
            query,
            f"{strip_duckdb_name_guesses(err) or 'query failed'}; sql: {query[:500]}",
            hint,
        )
        schema = _mentioned_table_schema(query)
        if schema:
            failed["table_schema"] = schema
            failed["recovery_hint"] = (failed.get("recovery_hint") or "") + " table_schema below carries exact columns and types — correct the query directly; do not probe with further queries."
        return failed
    rows = out.get("rows") or []
    if not rows and _os.environ.get("DIME_STRICT_NONEMPTY_SQL") == "1":
        return _failure(
            query,
            f"sql_exec: query returned 0 rows, so no answer can be published; sql: {query[:500]}",
        )
    tables = out["tables"]
    executed_sql = out.get("sql")
    if not isinstance(executed_sql, str) or not executed_sql.strip():
        executed_sql = execution_query
    meta: dict[str, Any] = {
        "source": SOURCE,
        "dataset": "warehouse",
        **warehouse_identity_meta(),
        "sql": query[:500],
        "tables": tables,
        "scope": scope_evidence_meta(executed_sql),
        "row_cap": RERUN_ROW_CAP,
        "timeout_s": RERUN_TIMEOUT_S,
        "capped": out.get("capped", False),
        "bytes_capped": bool(out.get("bytes_capped", False)),
        "completeness": (
            "bytes_capped" if out.get("bytes_capped")
            else "row_capped" if out.get("capped")
            else "complete"),
        "total_rows": out.get("total_rows", len(rows)),
        "ms": out.get("ms", 0),
        "empty_observation": len(rows) == 0,
        "result_type": "agent_sql_result",
        "model_projection": False,
        "like_cast_rewrites": like_casts,
        "season_literal_rewrites": season_flips,
        "mmss_cast_rewrites": mmss_casts,
        "method": (
            "agent-written read-only SQL executed under the shared kernel rails: "
            "SELECT/WITH only, one statement, writes blocked, tables limited to "
            f"the declared set, {RERUN_ROW_CAP} row cap, {RERUN_TIMEOUT_S}s "
            "statement timeout; rows are computed, not curated"
        ),
        "coverage": (
            f"Agent-written SQL over {', '.join(tables) if tables else 'no tables'}; "
            f"computed rows, never a curated table. SQL: {query[:300]}"
        ),
    }
    gdr_schema = schema_identity_meta(tables)
    if gdr_schema is not None:
        meta["gdr_schema"] = gdr_schema
    out_columns = out.get("columns", [])
    result = {
        "tool": TOOL,
        "ok": True,
        "rows": rows,
        "columns": out_columns,
        "row_count": len(rows),
        "sql": query,
        "meta": meta,
    }
    if out.get("bytes_capped"):
        total = out.get("total_rows", len(rows))
        result["meta"]["truncation_note"] = (
            f"Result truncated to {len(rows)} of {total} rows by the result-size budget — "
            "wide rows cost the context window every turn they stay visible. Project only "
            "the columns the answer needs instead of SELECT *, compute statistics "
            "(COUNT, AVG, sums, shares) inside the SQL query so the warehouse aggregates "
            "all rows, and page row-level artifact data with LIMIT ... OFFSET ... chunks."
        )
    elif out.get("capped"):
        total = out.get("total_rows", len(rows))
        result["meta"]["truncation_note"] = (
            f"Result truncated to {RERUN_ROW_CAP} of {total} rows — statistics computed "
            "over the returned rows describe a truncated cohort, not the full one. "
            "Cohort statistics (COUNT, AVG, sums, shares, quadrant means) belong inside "
            "the SQL query itself so the warehouse aggregates all rows; when the rows "
            "themselves are needed for a row-level artifact, page the cohort with "
            "LIMIT ... OFFSET ... chunks."
        )
    result["meta"].update(count_evidence_meta(query, out_columns, rows))
    schema_tables: dict[str, Any] = {}
    if tables:
        _present, columns = _get_warehouse_schema()
        for name in tables:
            if name in columns:
                schema_tables[name] = columns[name]
            elif name.lower() in columns:
                schema_tables[name] = columns[name.lower()]
    annotated_schema = annotate_schema({"tables": schema_tables})
    annotated = annotate_result(result, annotated_schema)
    uniform, lineage_reason = _certify_uniform_season_with_reason(meta["scope"], annotated_schema, tables)
    scope = annotated["meta"]["scope"]
    lineage = scope.get("season_lineage")
    if isinstance(lineage, dict):
        _certify_output_column_lineage(lineage, annotated_schema, out_columns)
        if uniform is not None:
            lineage["status"] = "certified_uniform"
        else:
            lineage["status"] = "unknown"
            if not isinstance(lineage.get("reason"), str):
                lineage["reason"] = lineage_reason
    if uniform is not None:
        scope["uniform_season"] = uniform
    return annotated
