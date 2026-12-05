from typing import Any

import sqlglot
from sqlglot import exp

_BASIS = "executed_sql_syntax"
_NOTE = "Syntactic echo of executed SQL, not proof the scope matches the ask."
_CLAUSE_CHARS = 160
_SET_OPERATIONS = (exp.Union, exp.Intersect, exp.Except)
_SEASON_CONSTRAINT_COLUMNS = {"season", "_season", "season_id", "season_year", "cap_season"}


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


def _seasonish_column(node: exp.Expression) -> bool:
    return isinstance(node, exp.Column) and (node.name or "").lower() in _SEASON_CONSTRAINT_COLUMNS


def _has_seasonish_column(node: exp.Expression) -> bool:
    return _seasonish_column(node) or node.find(exp.Column) is not None and any(
        _seasonish_column(column) for column in node.find_all(exp.Column))


def _literal_value(node: exp.Expression) -> str | int | None:
    if not isinstance(node, exp.Literal):
        return None
    text = str(node.this)
    if node.is_string:
        return text
    if text.isdecimal():
        try:
            return int(text)
        except ValueError:
            return None
    return text if text else None


def _simple_table(tree: exp.Expression) -> tuple[str | None, dict[str, str], str | None]:
    if not isinstance(tree, exp.Select):
        return None, {}, "unsupported_root"
    if tree.args.get("joins"):
        return None, {}, "join_scope"
    from_clause = tree.args.get("from") or tree.args.get("from_")
    source = from_clause.this if from_clause is not None else None
    if not isinstance(source, exp.Table) or not source.name:
        return None, {}, "unsupported_source"
    table = str(source.name)
    alias = str(source.alias or table)
    return table, {table.lower(): table, alias.lower(): table}, None


def _constraint_column(node: exp.Expression, table: str,
                       aliases: dict[str, str]) -> tuple[str, str] | None:
    if not _seasonish_column(node) or not isinstance(node, exp.Column):
        return None
    qualifier = str(node.table or "").lower()
    source_table = table if not qualifier else aliases.get(qualifier)
    if source_table is None:
        return None
    return source_table, str(node.name)


def _append_constraint(
    constraints: list[dict[str, Any]],
    reasons: list[str],
    predicate: exp.Expression,
    operator: str,
    table: str,
    aliases: dict[str, str],
) -> None:
    if isinstance(predicate, exp.EQ):
        pairs = ((predicate.this, predicate.expression), (predicate.expression, predicate.this))
    elif isinstance(predicate, exp.In):
        pairs = ((predicate.this, None),)
    else:
        return
    for column_side, literal_side in pairs:
        column = _constraint_column(column_side, table, aliases)
        if column is None:
            continue
        if isinstance(predicate, exp.In):
            values = predicate.expressions
            if len(values) != 1:
                _append_reason(reasons, "multi_value_in")
                return
            literal_side = values[0]
        literal = _literal_value(literal_side) if literal_side is not None else None
        if literal is None:
            _append_reason(reasons, "non_literal_season_constraint")
            return
        constraints.append({
            "clause": "where",
            "operator": operator,
            "table": column[0],
            "column": column[1],
            "literal": literal,
        })
        return
    if _has_seasonish_column(predicate):
        _append_reason(reasons, "unsupported_season_predicate")


def _collect_where_constraints(
    predicate: exp.Expression,
    constraints: list[dict[str, Any]],
    reasons: list[str],
    table: str,
    aliases: dict[str, str],
) -> None:
    if isinstance(predicate, exp.And):
        _collect_where_constraints(predicate.this, constraints, reasons, table, aliases)
        _collect_where_constraints(predicate.expression, constraints, reasons, table, aliases)
        return
    if isinstance(predicate, exp.EQ):
        _append_constraint(constraints, reasons, predicate, "eq", table, aliases)
        return
    if isinstance(predicate, exp.In):
        _append_constraint(constraints, reasons, predicate, "in_single", table, aliases)
        return
    if _has_seasonish_column(predicate):
        _append_reason(reasons, "unsupported_season_predicate")


def _season_constraints(tree: exp.Expression, nested: list[str]) -> tuple[list[dict[str, Any]], list[str]]:
    reasons: list[str] = []
    if nested:
        return [], ["nested_scope"]
    table, aliases, source_reason = _simple_table(tree)
    if source_reason is not None or table is None:
        return [], [source_reason or "unsupported_source"]
    where = tree.args.get("where") if isinstance(tree, exp.Select) else None
    if not isinstance(where, exp.Where) or where.this is None:
        return [], []
    predicate = where.this
    if predicate.find(exp.Or) is not None:
        return [], ["or_predicate"]
    for negated in predicate.find_all(exp.Not):
        if _has_seasonish_column(negated):
            _append_reason(reasons, "negated_season_predicate")
    if reasons:
        return [], reasons
    constraints: list[dict[str, Any]] = []
    _collect_where_constraints(predicate, constraints, reasons, table, aliases)
    having = tree.args.get("having")
    if isinstance(having, exp.Having) and having.this is not None and _has_seasonish_column(having.this):
        _append_reason(reasons, "unsupported_having_season_predicate")
    if reasons:
        return [], reasons
    return constraints, []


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
        if isinstance(tree, exp.Select):
            constraints, constraint_reasons = _season_constraints(tree, nested)
            if constraints:
                out["season_constraints"] = constraints
            if constraint_reasons:
                out["season_constraint_reasons"] = constraint_reasons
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
