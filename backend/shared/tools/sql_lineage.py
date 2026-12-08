from typing import Any

from sqlglot import exp

_SET_OPERATIONS = (exp.Union, exp.Intersect, exp.Except)
_SEASON_CONSTRAINT_COLUMNS = {"season", "_season", "season_id", "season_year", "cap_season"}
_MAX_LINEAGE_SOURCES = 64
_MAX_ROW_LINEAGE = 64


def _append_reason(reasons: list[str], reason: str) -> None:
    if reason not in reasons:
        reasons.append(reason)


def _seasonish_name(name: object) -> bool:
    return str(name or "").lower() in _SEASON_CONSTRAINT_COLUMNS


def _seasonish_column(node: exp.Expression) -> bool:
    return isinstance(node, exp.Column) and _seasonish_name(node.name)


def _has_seasonish_column(node: exp.Expression) -> bool:
    return _seasonish_column(node) or any(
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


def _lineage_state() -> dict[str, Any]:
    return {
        "counter": 0,
        "sources": {},
        "constraints": {},
        "constraint_order": [],
        "deferred_constraints": [],
        "unknowns": [],
        "cte_stack": [],
    }


def _lineage_unknown(state: dict[str, Any], reason: str) -> None:
    _append_reason(state["unknowns"], reason)


def _empty_relation() -> dict[str, Any]:
    return {
        "kind": "empty",
        "sources": set(),
        "order": None,
        "index_refs": None,
        "star": True,
        "unscoped_rows": True,
        "provenance": [frozenset()],
    }


def _table_relation(state: dict[str, Any], table: str, alias: str) -> dict[str, Any]:
    state["counter"] += 1
    source_id = f"s{state['counter']}"
    if state["counter"] > _MAX_LINEAGE_SOURCES:
        _lineage_unknown(state, "lineage_source_cap")
    state["sources"][source_id] = {
        "id": source_id,
        "table": table,
        "alias": alias,
    }
    return {
        "kind": "table",
        "source": source_id,
        "sources": {source_id},
        "order": None,
        "index_refs": None,
        "star": True,
        "unscoped_rows": False,
        "provenance": [frozenset({source_id})],
    }


def _cte_map(node: exp.Expression, inherited: dict[str, exp.CTE]) -> dict[str, exp.CTE]:
    out = dict(inherited)
    with_node = node.args.get("with") or node.args.get("with_")
    if not isinstance(with_node, exp.With):
        return out
    for cte in with_node.expressions or []:
        if isinstance(cte, exp.CTE) and cte.alias:
            out[str(cte.alias).lower()] = cte
    return out


def _output_name(expression: exp.Expression) -> str | None:
    if isinstance(expression, exp.Alias):
        return str(expression.alias or "") or None
    if isinstance(expression, exp.Column):
        return str(expression.name or "") or None
    alias = str(expression.alias or "") if hasattr(expression, "alias") else ""
    return alias or None


def _rename_outputs(
    relation: dict[str, Any],
    alias: exp.Expression | None,
    state: dict[str, Any],
) -> dict[str, Any]:
    if alias is None or not isinstance(alias, exp.TableAlias):
        return relation
    columns = alias.args.get("columns") or []
    if not columns:
        return relation
    names = [str(column.name or "") for column in columns if isinstance(column, exp.Identifier)]
    if len(names) != len(columns):
        _lineage_unknown(state, "output_column_list_unreadable")
    order = relation.get("order")
    index_refs = relation.get("index_refs")
    renamed_refs: list[list[tuple[str, str]] | None] = []
    if order is None or index_refs is None:
        renamed_refs = [None for _name in names]
        if names:
            _lineage_unknown(state, "positional_output_lineage_unknown")
    else:
        if len(names) != len(order):
            _lineage_unknown(state, "output_column_list_mismatch")
        for index, _name in enumerate(names):
            renamed_refs.append(index_refs[index] if index < len(index_refs) else None)
    return {
        "kind": "relational",
        "sources": set(relation.get("sources") or set()),
        "order": names,
        "index_refs": renamed_refs,
        "star": bool(relation.get("star")),
        "unscoped_rows": bool(relation.get("unscoped_rows")),
        "provenance": list(relation.get("provenance") or [frozenset()]),
    }


def _relation_column_refs(
    relation: dict[str, Any],
    column: str,
) -> tuple[list[tuple[str, str]], str | None]:
    name = str(column or "")
    if relation.get("kind") == "table":
        source = relation.get("source")
        return ([(str(source), name)] if source else []), None
    if relation.get("kind") == "passthrough":
        target = relation.get("target")
        if isinstance(target, dict):
            return _relation_column_refs(target, column)
        return [], "positional_output_lineage_unknown"
    order = relation.get("order")
    index_refs = relation.get("index_refs")
    if order is None or index_refs is None:
        return [], "positional_output_lineage_unknown"
    positions = [index for index, output in enumerate(order) if str(output or "").lower() == name.lower()]
    if len(positions) > 1:
        return [], "ambiguous_output_column_lineage"
    if not positions:
        return [], "output_column_not_found"
    refs = index_refs[positions[0]]
    if refs is None:
        return [], "expression_output_lineage_unknown"
    return list(refs), None


def _resolve_column_refs(
    column: exp.Column,
    env: dict[str, dict[str, Any]],
) -> tuple[list[tuple[str, str]], str | None]:
    qualifier = str(column.table or "").lower()
    if qualifier:
        relation = env.get(qualifier)
        if relation is None:
            return [], "unknown_table_alias"
        return _relation_column_refs(relation, str(column.name or ""))
    owners: list[list[tuple[str, str]]] = []
    inspection_errors: list[str] = []
    seen: set[int] = set()
    for relation in env.values():
        marker = id(relation)
        if marker in seen:
            continue
        seen.add(marker)
        refs, reason = _relation_column_refs(relation, str(column.name or ""))
        if refs:
            owners.append(refs)
        elif reason and reason != "output_column_not_found":
            inspection_errors.append(reason)
    if len(owners) == 1:
        return list(owners[0]), None
    if len(owners) > 1:
        return [], "ambiguous_unqualified_column"
    if inspection_errors:
        return [], inspection_errors[0]
    return [], "output_column_not_found"


def _source_alias(node: exp.Expression, fallback: str) -> str:
    alias = str(node.alias or "") if hasattr(node, "alias") else ""
    return alias or fallback


def _analyze_query(
    node: exp.Expression,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    scoped_ctes = _cte_map(node, ctes)
    if isinstance(node, exp.Select):
        return _analyze_select(node, scoped_ctes, state)
    if isinstance(node, _SET_OPERATIONS):
        return _analyze_set_operation(node, scoped_ctes, state)
    if isinstance(node, exp.Subquery):
        return _analyze_subquery(node, scoped_ctes, state)
    if isinstance(node, exp.Table):
        return _analyze_table(node, scoped_ctes, state)
    _lineage_unknown(state, "unsupported_lineage_root")
    return _empty_relation()


def _analyze_table(
    node: exp.Table,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    table = str(node.name or "")
    alias = str(node.alias or table)
    cte = ctes.get(table.lower())
    if cte is None:
        return _table_relation(state, table, alias)
    key = table.lower()
    if key in state["cte_stack"]:
        _lineage_unknown(state, "recursive_cte_lineage")
        return _empty_relation()
    state["cte_stack"].append(key)
    relation = _analyze_query(cte.this, ctes, state) if cte.this is not None else _empty_relation()
    state["cte_stack"].pop()
    return _rename_outputs(relation, cte.args.get("alias"), state)


def _analyze_subquery(
    node: exp.Subquery,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    inner = node.this
    relation = _analyze_query(inner, ctes, state) if isinstance(inner, exp.Expression) else _empty_relation()
    return _rename_outputs(relation, node.args.get("alias"), state)


def _analyze_source(
    node: exp.Expression,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    if isinstance(node, exp.Table):
        return _analyze_table(node, ctes, state)
    if isinstance(node, exp.Subquery):
        return _analyze_subquery(node, ctes, state)
    if isinstance(node, (exp.Select,) + _SET_OPERATIONS):
        return _analyze_query(node, ctes, state)
    return _empty_relation()


def _and_components(predicate: exp.Expression) -> list[exp.Expression]:
    if isinstance(predicate, exp.And):
        return _and_components(predicate.this) + _and_components(predicate.expression)
    return [predicate]


def _add_constraint(
    state: dict[str, Any],
    source: str,
    column: str,
    literal: str | int,
    operator: str,
    clause: str,
    via: str | None = None,
) -> bool:
    source_info = state["sources"].get(source)
    if source_info is None:
        return False
    entry: dict[str, Any] = {
        "clause": clause,
        "operator": operator,
        "table": source_info["table"],
        "column": column,
        "literal": literal,
        "source": source,
    }
    if via is not None:
        entry["via"] = via
    if via is not None:
        fingerprint = (
            source, column.lower(), operator, clause, repr(literal), via)
        for existing in state["constraints"].get(source, []):
            current = (
                source, str(existing.get("column") or "").lower(),
                existing.get("operator"), existing.get("clause"),
                repr(existing.get("literal")), existing.get("via"))
            if current == fingerprint:
                return False
    state["constraints"].setdefault(source, []).append(entry)
    state["constraint_order"].append(entry)
    return True


def _season_refs(refs: list[tuple[str, str]]) -> list[tuple[str, str]]:
    return [(source, column) for source, column in refs if _seasonish_name(column)]


def _resolved_season_refs(
    node: exp.Expression,
    env: dict[str, dict[str, Any]],
) -> tuple[list[tuple[str, str]], str | None]:
    if not isinstance(node, exp.Column):
        return [], None
    refs, reason = _resolve_column_refs(node, env)
    return _season_refs(refs), reason


def _apply_literal_constraint(
    column_node: exp.Expression,
    literal_node: exp.Expression,
    operator: str,
    clause: str,
    env: dict[str, dict[str, Any]],
    state: dict[str, Any],
) -> bool:
    if not isinstance(column_node, exp.Column):
        return False
    literal = _literal_value(literal_node)
    if literal is None:
        return False
    refs, reason = _resolve_column_refs(column_node, env)
    season_refs = _season_refs(refs)
    if not season_refs:
        if _seasonish_column(column_node):
            candidates: list[tuple[str, str]] = []
            seen_relations: set[int] = set()
            for relation in env.values():
                if id(relation) in seen_relations:
                    continue
                seen_relations.add(id(relation))
                candidate_refs, _candidate_reason = _relation_column_refs(
                    relation, str(column_node.name or ""))
                candidates.extend(_season_refs(candidate_refs))
            if candidates:
                state["deferred_constraints"].append({
                    "column": str(column_node.name or ""),
                    "literal": literal,
                    "operator": operator,
                    "clause": clause,
                    "refs": [
                        {"source": source, "column": column}
                        for source, column in candidates
                    ],
                })
            else:
                _lineage_unknown(state, reason or "season_column_lineage_unknown")
        return False
    for source, column in season_refs:
        _add_constraint(state, source, column, literal, operator, clause)
    return True


def _link_columns(
    left: exp.Expression,
    right: exp.Expression,
    env: dict[str, dict[str, Any]],
    state: dict[str, Any],
) -> list[tuple[tuple[str, str], tuple[str, str]]]:
    if not isinstance(left, exp.Column) or not isinstance(right, exp.Column):
        return []
    left_refs, left_reason = _resolve_column_refs(left, env)
    right_refs, right_reason = _resolve_column_refs(right, env)
    left_season = _season_refs(left_refs)
    right_season = _season_refs(right_refs)
    if not left_season or not right_season:
        if (_seasonish_column(left) or _seasonish_column(right)) and (
                left_reason or right_reason):
            _lineage_unknown(state, left_reason or right_reason or "season_column_lineage_unknown")
        return []
    return [(left_ref, right_ref) for left_ref in left_season for right_ref in right_season]


def _extract_predicates(
    predicate: exp.Expression,
    clause: str,
    env: dict[str, dict[str, Any]],
    state: dict[str, Any],
    links: list[tuple[tuple[str, str], tuple[str, str]]],
) -> None:
    for component in _and_components(predicate):
        if component.find(exp.Subquery) is not None or isinstance(component, exp.Exists):
            if _has_seasonish_column(component):
                _lineage_unknown(state, "subquery_season_predicate")
            continue
        negated = any(_has_seasonish_column(node) for node in component.find_all(exp.Not))
        if negated or isinstance(component, exp.Not) and _has_seasonish_column(component):
            _lineage_unknown(state, "negated_season_predicate")
            continue
        if isinstance(component, exp.Or):
            if _has_seasonish_column(component):
                _lineage_unknown(state, "or_predicate")
            continue
        applied = False
        if isinstance(component, exp.EQ):
            pairs = ((component.this, component.expression), (component.expression, component.this))
            for column_side, literal_side in pairs:
                if isinstance(column_side, exp.Column):
                    applied = _apply_literal_constraint(
                        column_side, literal_side, "eq", clause, env, state) or applied
            links.extend(_link_columns(component.this, component.expression, env, state))
        elif isinstance(component, exp.In) and isinstance(component.this, exp.Column):
            values = component.expressions
            if len(values) != 1:
                refs, reason = _resolve_column_refs(component.this, env)
                if _seasonish_column(component.this) or _season_refs(refs) or reason and _seasonish_column(component.this):
                    _lineage_unknown(state, "multi_value_in")
            else:
                applied = _apply_literal_constraint(
                    component.this, values[0], "in_single", clause, env, state)
        if not applied and _has_seasonish_column(component):
            if not isinstance(component, (exp.EQ, exp.In)):
                _lineage_unknown(state, "unsupported_season_predicate")


def _constraint_literals(
    state: dict[str, Any],
    ref: tuple[str, str],
) -> dict[str, str | int]:
    source, column = ref
    values: dict[str, str | int] = {}
    for entry in state["constraints"].get(source, []):
        if str(entry.get("column") or "").lower() == column.lower():
            values[repr(entry.get("literal"))] = entry.get("literal")
    return values


def _propagate_links(
    state: dict[str, Any],
    links: list[tuple[tuple[str, str], tuple[str, str]]],
) -> None:
    for _round in range(8):
        changed = False
        for left, right in links:
            for source_ref, target_ref in ((left, right), (right, left)):
                for literal in list(_constraint_literals(state, source_ref).values()):
                    target_values = _constraint_literals(state, target_ref)
                    if repr(literal) in target_values:
                        continue
                    changed = _add_constraint(
                        state, target_ref[0], target_ref[1], literal,
                        "eq", "column_equality", "column_equality") or changed
        if not changed:
            return
    _lineage_unknown(state, "lineage_propagation_cap")


def _star_relation(
    expression: exp.Expression,
    env: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    if isinstance(expression, exp.Star):
        unique: list[dict[str, Any]] = []
        seen: set[int] = set()
        for relation in env.values():
            if id(relation) not in seen:
                seen.add(id(relation))
                unique.append(relation)
        return unique[0] if len(unique) == 1 else None
    if isinstance(expression, exp.Column) and isinstance(expression.this, exp.Star):
        return env.get(str(expression.table or "").lower())
    return None


def _capped_rows(rows: list[frozenset[str]]) -> list[frozenset[str]]:
    capped: list[frozenset[str]] = []
    for row in rows:
        if len(capped) >= _MAX_ROW_LINEAGE:
            break
        capped.append(row)
    return capped


def _combined_provenance(
    relations: list[dict[str, Any]],
    state: dict[str, Any],
    optional_indexes: set[int] | None = None,
) -> list[frozenset[str]]:
    rows: list[frozenset[str]] = [frozenset()]
    for index, relation in enumerate(relations):
        branches = list(relation.get("provenance") or [frozenset()])
        if optional_indexes is not None and index in optional_indexes:
            branches.append(frozenset())
        combined = {
            frozenset(set(row) | set(branch))
            for row in rows for branch in branches
        }
        rows = sorted(combined, key=lambda item: tuple(sorted(item)))
        if len(rows) > _MAX_ROW_LINEAGE:
            _lineage_unknown(state, "row_lineage_cap")
            return _capped_rows(rows)
    return rows


def _union_provenance(
    left: dict[str, Any],
    right: dict[str, Any],
    state: dict[str, Any],
) -> list[frozenset[str]]:
    rows = sorted(
        set(left.get("provenance") or [frozenset()]) | set(right.get("provenance") or [frozenset()]),
        key=lambda item: tuple(sorted(item)))
    if len(rows) > _MAX_ROW_LINEAGE:
        _lineage_unknown(state, "row_lineage_cap")
        return _capped_rows(rows)
    return rows


def _analyze_select(
    tree: exp.Select,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    env: dict[str, dict[str, Any]] = {}
    input_relations: list[dict[str, Any]] = []
    relation_sources: set[str] = set()
    predicates: list[tuple[exp.Expression, str]] = []
    from_clause = tree.args.get("from") or tree.args.get("from_")
    source_nodes: list[tuple[exp.Expression, str]] = []
    if from_clause is not None and from_clause.this is not None:
        source_nodes.append((from_clause.this, "from"))
    joins = tree.args.get("joins") or []
    optional_join_indexes: set[int] = set()
    for join in joins:
        if isinstance(join, exp.Join) and join.this is not None:
            source_nodes.append((join.this, "join"))
            side = str(join.args.get("side") or "").upper()
            if side == "LEFT":
                optional_join_indexes.add(len(source_nodes) - 1)
            elif side in {"RIGHT", "FULL"}:
                _lineage_unknown(state, "outer_join_lineage")
    for node, _origin in source_nodes:
        relation = _analyze_source(node, ctes, state)
        fallback = str(node.name or f"source_{len(env) + 1}") if hasattr(node, "name") else f"source_{len(env) + 1}"
        alias = _source_alias(node, fallback).lower()
        if alias in env:
            _lineage_unknown(state, "duplicate_source_alias")
        else:
            env[alias] = relation
        relation_sources.update(relation.get("sources") or set())
        input_relations.append(relation)
    links: list[tuple[tuple[str, str], tuple[str, str]]] = []
    for join in joins:
        if not isinstance(join, exp.Join):
            continue
        on = join.args.get("on")
        side = str(join.args.get("side") or "").upper()
        kind = str(join.args.get("kind") or "").upper()
        inner = not side and kind in {"", "INNER"}
        if isinstance(on, exp.Expression) and inner:
            predicates.append((on, "join_on"))
        using = join.args.get("using") or []
        if inner and using:
            join_fallback = str(join.this.name or "joined") if isinstance(join.this, exp.Table) else "joined"
            join_alias = _source_alias(join.this, join_fallback).lower()
            join_relation = env.get(join_alias)
            for identifier in using:
                column = str(identifier.name or identifier.this or "") if isinstance(identifier, exp.Identifier) else str(identifier)
                if not _seasonish_name(column) or join_relation is None:
                    continue
                right_refs, _right_reason = _relation_column_refs(join_relation, column)
                right_season = _season_refs(right_refs)
                left_owners: list[list[tuple[str, str]]] = []
                for alias, relation in env.items():
                    if alias == join_alias:
                        continue
                    left_refs, _left_reason = _relation_column_refs(relation, column)
                    if _season_refs(left_refs):
                        left_owners.append(_season_refs(left_refs))
                if len(left_owners) == 1 and right_season:
                    links.extend((left, right) for left in left_owners[0] for right in right_season)
    where = tree.args.get("where")
    if isinstance(where, exp.Where) and where.this is not None:
        predicates.append((where.this, "where"))
    having = tree.args.get("having")
    if isinstance(having, exp.Having) and having.this is not None:
        predicates.append((having.this, "having"))
    for predicate, clause in predicates:
        _extract_predicates(predicate, clause, env, state, links)
    _propagate_links(state, links)
    if len(tree.expressions) == 1:
        star_expression = tree.expressions[0]
        star_target = _star_relation(star_expression, env)
        unique_relations = {id(relation): relation for relation in env.values()}
        if star_target is not None and (
                isinstance(star_expression, exp.Column) or len(unique_relations) == 1):
            return {
                "kind": "passthrough",
                "target": star_target,
                "sources": set(star_target.get("sources") or set()),
                "order": None,
                "index_refs": None,
                "star": True,
                "unscoped_rows": bool(star_target.get("unscoped_rows")),
                "provenance": list(star_target.get("provenance") or [frozenset()]),
            }
    order: list[str | None] = []
    index_refs: list[list[tuple[str, str]] | None] = []
    star = False
    for expression in tree.expressions:
        if expression.find(exp.Subquery) is not None:
            _lineage_unknown(state, "scalar_subquery_lineage")
        if isinstance(expression, exp.Star) or (
                isinstance(expression, exp.Column)
                and isinstance(expression.this, exp.Star)):
            source_relation = _star_relation(expression, env)
            source_order = source_relation.get("order") if source_relation is not None else None
            source_refs = source_relation.get("index_refs") if source_relation is not None else None
            if source_order is not None and source_refs is not None:
                order.extend(source_order)
                index_refs.extend(list(item) if item is not None else None for item in source_refs)
            else:
                star = True
                order.append(None)
                index_refs.append(None)
            continue
        name = _output_name(expression)
        inner = expression.this if isinstance(expression, exp.Alias) else expression
        refs: list[tuple[str, str]] | None = None
        if isinstance(inner, exp.Column):
            resolved, _reason = _resolve_column_refs(inner, env)
            refs = resolved
        order.append(name)
        index_refs.append(refs)
    if star:
        order = None
        index_refs = None
    return {
        "kind": "relational",
        "sources": relation_sources,
        "order": order,
        "index_refs": index_refs,
        "star": star,
        "unscoped_rows": not relation_sources,
        "provenance": _combined_provenance(input_relations, state, optional_join_indexes),
    }


def _analyze_set_operation(
    tree: exp.Expression,
    ctes: dict[str, exp.CTE],
    state: dict[str, Any],
) -> dict[str, Any]:
    left = tree.this
    right = tree.args.get("expression")
    if not isinstance(left, exp.Expression) or not isinstance(right, exp.Expression):
        _lineage_unknown(state, "set_operation_shape_unknown")
        return _empty_relation()
    left_relation = _analyze_query(left, ctes, state)
    right_relation = _analyze_query(right, ctes, state)
    sources = set(left_relation.get("sources") or set()) | set(right_relation.get("sources") or set())
    left_order = left_relation.get("order")
    right_order = right_relation.get("order")
    left_refs = left_relation.get("index_refs")
    right_refs = right_relation.get("index_refs")
    if tree.args.get("by_name"):
        return {
            "kind": "relational",
            "sources": sources,
            "order": None,
            "index_refs": None,
            "star": True,
            "unscoped_rows": bool(left_relation.get("unscoped_rows") or right_relation.get("unscoped_rows")),
            "provenance": _union_provenance(left_relation, right_relation, state),
        }
    if left_order is None or right_order is None or left_refs is None or right_refs is None:
        return {
            "kind": "relational",
            "sources": sources,
            "order": None,
            "index_refs": None,
            "star": True,
            "unscoped_rows": bool(left_relation.get("unscoped_rows") or right_relation.get("unscoped_rows")),
            "provenance": _union_provenance(left_relation, right_relation, state),
        }
    if len(left_order) != len(right_order):
        _lineage_unknown(state, "set_operation_arity_mismatch")
        return {
            "kind": "relational",
            "sources": sources,
            "order": None,
            "index_refs": None,
            "star": True,
            "unscoped_rows": bool(left_relation.get("unscoped_rows") or right_relation.get("unscoped_rows")),
            "provenance": _union_provenance(left_relation, right_relation, state),
        }
    order: list[str | None] = []
    index_refs: list[list[tuple[str, str]] | None] = []
    for index in range(len(left_order)):
        order.append(left_order[index] or right_order[index])
        left_item = left_refs[index]
        right_item = right_refs[index]
        if left_item is None or right_item is None or not left_item or not right_item:
            index_refs.append(None)
        else:
            index_refs.append(list(left_item) + list(right_item))
    return {
        "kind": "relational",
        "sources": sources,
        "order": order,
        "index_refs": index_refs,
        "star": False,
        "unscoped_rows": bool(left_relation.get("unscoped_rows") or right_relation.get("unscoped_rows")),
        "provenance": _union_provenance(left_relation, right_relation, state),
    }


def _output_column_lineage(relation: dict[str, Any]) -> list[dict[str, Any]]:
    if relation.get("kind") == "passthrough":
        wildcard: list[dict[str, Any]] = []
        for name in sorted(_SEASON_CONSTRAINT_COLUMNS):
            refs, _reason = _relation_column_refs(relation, name)
            if refs:
                wildcard.append({
                    "column": name,
                    "status": "direct",
                    "refs": [
                        {"source": source, "column": column}
                        for source, column in refs
                    ],
                    "wildcard": True,
                })
            else:
                wildcard.append({
                    "column": name,
                    "status": "unknown",
                    "reason": "positional_output_lineage_unknown",
                    "wildcard": True,
                })
        return wildcard
    order = relation.get("order")
    index_refs = relation.get("index_refs")
    if order is None or index_refs is None:
        return []
    output: list[dict[str, Any]] = []
    for index, name in enumerate(order):
        if not isinstance(name, str) or not _seasonish_name(name):
            continue
        refs = index_refs[index] if index < len(index_refs) else None
        if refs:
            output.append({
                "column": name,
                "status": "direct",
                "refs": [
                    {"source": source, "column": column}
                    for source, column in refs
                ],
            })
        else:
            output.append({
                "column": name,
                "status": "unknown",
                "reason": "expression_output_lineage_unknown",
            })
    return output


def _lineage_payload(
    tree: exp.Expression,
) -> tuple[list[dict[str, Any]], list[str], dict[str, Any]]:
    state = _lineage_state()
    relation = _empty_relation()
    if isinstance(tree, (exp.Select,) + _SET_OPERATIONS):
        relation = _analyze_query(tree, {}, state)
    else:
        _lineage_unknown(state, "unsupported_root")
    constraints: list[dict[str, Any]] = []
    lineage_constraints: list[dict[str, Any]] = []
    for entry in state["constraint_order"]:
        public = {
            "clause": entry["clause"],
            "operator": entry["operator"],
            "table": entry["table"],
            "column": entry["column"],
            "literal": entry["literal"],
        }
        if entry.get("via") is not None:
            public["via"] = entry["via"]
        constraints.append(public)
        lineage_item = dict(public)
        lineage_item["source"] = entry["source"]
        lineage_constraints.append(lineage_item)
    sources = list(state["sources"].values())
    unknowns = list(state["unknowns"])
    lineage: dict[str, Any] = {
        "status": "unknown" if unknowns else "traced",
        "sources": sources,
        "constraints": lineage_constraints,
    }
    if state["deferred_constraints"]:
        lineage["deferred_constraints"] = list(state["deferred_constraints"])
    output_columns = _output_column_lineage(relation)
    if output_columns:
        lineage["output_columns"] = output_columns
    provenance = relation.get("provenance") or [frozenset()]
    lineage["row_lineage"] = [
        sorted(row) for row in sorted(provenance, key=lambda item: tuple(sorted(item)))
    ]
    if relation.get("unscoped_rows"):
        lineage["unscoped_rows"] = True
    if unknowns:
        lineage["reason"] = unknowns[0]
        lineage["reasons"] = unknowns[:6]
    return constraints, unknowns, lineage
