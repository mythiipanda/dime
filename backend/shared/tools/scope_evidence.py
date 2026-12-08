from typing import Any

import sqlglot
from sqlglot import exp

from .season_semantics import table_has_declared_season_columns
from .sql_lineage import _lineage_payload

_BASIS = "executed_sql_syntax"
_NOTE = "Syntactic echo of executed SQL, not proof the scope matches the ask."
_CLAUSE_CHARS = 160
_SET_OPERATIONS = (exp.Union, exp.Intersect, exp.Except)


def _unavailable(reason: str) -> dict[str, Any]:
    return {
        "status": "unavailable",
        "basis": _BASIS,
        "reason": reason,
        "note": _NOTE,
    }


def _clip(text: str) -> tuple[str, bool]:
    if len(text) <= _CLAUSE_CHARS:
        return text, False
    return text[:_CLAUSE_CHARS - 1] + "…", True


def _append_reason(reasons: list[str], reason: str) -> None:
    if reason not in reasons:
        reasons.append(reason)


def _expression_text(node: exp.Expression) -> str | None:
    try:
        text = node.sql(dialect="duckdb")
    except Exception:
        return None
    return text if text else None


def _add_clause(out: dict[str, Any], key: str, node: exp.Expression, reasons: list[str]) -> None:
    text = _expression_text(node)
    if text is None:
        _append_reason(reasons, f"{key}_unavailable")
        return
    clipped, truncated = _clip(text)
    out[key] = clipped
    if truncated:
        out[f"{key}_truncated"] = True
        out[f"{key}_chars"] = len(text)
        _append_reason(reasons, "clause_truncated")


def _integer_literal(node: exp.Expression) -> int | None:
    if not isinstance(node, exp.Literal) or node.is_string:
        return None
    text = str(node.this)
    if not text.isdecimal():
        return None
    try:
        return int(text)
    except (TypeError, ValueError):
        return None


def _add_limit(out: dict[str, Any], tree: exp.Expression, reasons: list[str]) -> None:
    limit = tree.args.get("limit")
    if not isinstance(limit, exp.Limit) or limit.expression is None:
        return
    number = _integer_literal(limit.expression)
    if number is not None:
        out["limit"] = number
        return
    _append_reason(reasons, "non_literal_limit")
    text = _expression_text(limit.expression)
    if text is None:
        _append_reason(reasons, "limit_unavailable")
        return
    clipped, truncated = _clip(text)
    out["limit_sql"] = clipped
    if truncated:
        out["limit_sql_truncated"] = True
        out["limit_sql_chars"] = len(text)
        _append_reason(reasons, "clause_truncated")


def _has_node(tree: exp.Expression, kinds: tuple[type[exp.Expression], ...]) -> bool:
    return isinstance(tree, kinds) or tree.find(*kinds) is not None


def _nested_scope(tree: exp.Expression) -> list[str]:
    nested: list[str] = []
    if _has_node(tree, (exp.CTE,)):
        nested.append("cte")
    if _has_node(tree, (exp.Subquery, exp.Exists)):
        nested.append("subquery")
    if _has_node(tree, _SET_OPERATIONS):
        nested.append("set_operation")
    select_count = sum(1 for _node in tree.find_all(exp.Select))
    if select_count > 1 and not nested:
        nested.append("nested_select")
    return nested


def scope_evidence_meta(sql: str) -> dict[str, Any]:
    if not isinstance(sql, str) or not sql.strip():
        return _unavailable("missing_sql")
    try:
        statements = [tree for tree in sqlglot.parse(sql, read="duckdb") if tree is not None]
    except Exception:
        return _unavailable("parse_failure")
    if len(statements) != 1:
        return _unavailable("multiple_statements" if statements else "empty_statement")
    tree = statements[0]
    try:
        reasons: list[str] = []
        nested = _nested_scope(tree)
        out: dict[str, Any] = {"status": "ok", "basis": _BASIS}
        constraints, constraint_reasons, lineage = _lineage_payload(tree)
        if constraints:
            out["season_constraints"] = constraints
        if constraint_reasons:
            out["season_constraint_reasons"] = constraint_reasons
        season_bearing_source = any(
            isinstance(source, dict) and table_has_declared_season_columns(str(source.get("table") or ""))
            for source in lineage.get("sources") or [])
        if (
            constraints or constraint_reasons or nested or season_bearing_source
            or lineage.get("deferred_constraints") or lineage.get("output_columns")
            or lineage.get("status") != "traced"):
            out["season_lineage"] = lineage
        if isinstance(tree, exp.Select):
            where = tree.args.get("where")
            if isinstance(where, exp.Where) and where.this is not None:
                _add_clause(out, "where", where.this, reasons)
            elif where is not None:
                _append_reason(reasons, "where_unavailable")
            having = tree.args.get("having")
            if isinstance(having, exp.Having) and having.this is not None:
                _add_clause(out, "having", having.this, reasons)
            elif having is not None:
                _append_reason(reasons, "having_unavailable")
            if tree.args.get("qualify") is not None:
                _append_reason(reasons, "qualify_not_echoed")
        elif not nested:
            _append_reason(reasons, "unsupported_root")
        _add_limit(out, tree, reasons)
        if nested:
            out["nested_scope"] = nested
        if reasons:
            out["partial_reasons"] = reasons
        if nested or reasons:
            out["status"] = "partial"
        out["note"] = _NOTE
        return out
    except Exception:
        return _unavailable("inspection_failure")
