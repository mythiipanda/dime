import json
from pathlib import Path

CORPUS_PATH = Path(__file__).resolve().parent / "fixtures" / "contract_corpus_cap_trade_scenario.json"

MISSING = object()


def load_corpus():
    return json.loads(CORPUS_PATH.read_text(encoding="utf-8"))


def canonical_corpus_bytes(corpus):
    return (json.dumps(corpus, indent=1, ensure_ascii=False) + "\n").encode("utf-8")


def resolve_path(value, path):
    if not path:
        return value
    current = [value]
    for raw_token in str(path).split("."):
        if not raw_token:
            continue
        expand = raw_token.endswith("[*]")
        token = raw_token[:-3] if expand else raw_token
        if token:
            stepped = []
            for item in current:
                if item is MISSING:
                    continue
                if isinstance(item, dict) and token in item:
                    stepped.append(item[token])
                elif isinstance(item, (list, tuple)) and token.isdigit() and int(token) < len(item):
                    stepped.append(item[int(token)])
            current = stepped
        if expand or raw_token == "[*]":
            following = []
            for item in current:
                if isinstance(item, (list, tuple)):
                    following.extend(item)
                elif isinstance(item, dict):
                    following.extend(item.values())
            current = following
    if not current:
        return MISSING
    if len(current) == 1:
        return current[0]
    return list(current)


def path_present(value, path):
    probe = value
    for token in str(path).split("."):
        if token == "[*]":
            return probe is not MISSING and probe is not None
        if not isinstance(probe, dict) or token not in probe:
            return False
        probe = probe[token]
    return True


def when_matches(cond, scope, root):
    if not cond:
        return True
    path = cond["path"]
    if str(path).startswith("root."):
        target = resolve_path(root, str(path)[len("root."):])
    else:
        target = resolve_path(scope, path)
    if target is MISSING:
        return False
    return target == cond.get("eq")


def scoped_path(scope, root, path):
    if str(path).startswith("root."):
        return resolve_path(root, str(path)[len("root."):])
    return resolve_path(scope, path)


def foreach_scopes(result, foreach):
    scopes = []
    for path in str(foreach).split(","):
        resolved = resolve_path(result, path.strip())
        if resolved is MISSING:
            continue
        if isinstance(resolved, list):
            scopes.extend(item for item in resolved if isinstance(item, dict))
        elif isinstance(resolved, dict):
            scopes.append(resolved)
    return scopes


def check_linear(result, relation, errors):
    scopes = [(result, result)]
    if "foreach" in relation:
        scopes = [(scope, result) for scope in foreach_scopes(result, relation["foreach"])]
    for scope, root in scopes:
        if not when_matches(relation.get("when"), scope, root):
            continue
        target = scoped_path(scope, root, relation["target"])
        if target is MISSING or target is None:
            errors.append(f"{relation['id']}: target {relation['target']} missing or null")
            continue
        total = 0
        missing_term = False
        for term in relation["terms"]:
            value = scoped_path(scope, root, term["path"])
            if value is MISSING or value is None:
                missing_term = True
                errors.append(f"{relation['id']}: term {term['path']} missing or null")
                break
            total += term["coeff"] * value
        if missing_term:
            continue
        if target != total:
            errors.append(f"{relation['id']}: {relation['target']}={target} but terms sum to {total}")


def check_relation(result, relation, errors):
    kind = relation["kind"]
    if kind == "linear":
        check_linear(result, relation, errors)
        return
    if kind == "legal_iff_no_issues":
        legal = resolve_path(result, relation["legal_path"])
        issues = resolve_path(result, relation["issues_path"])
        if legal is MISSING or issues is MISSING:
            errors.append(f"{relation['id']}: legal or issues path missing")
            return
        expected = len(issues) == 0
        if legal != expected:
            errors.append(f"{relation['id']}: legal={legal} but issues={issues!r}")
        return
    if kind == "step_chain":
        rows = resolve_path(result, relation["rows_path"])
        before = resolve_path(result, relation["payroll_before_path"])
        after = resolve_path(result, relation["payroll_after_path"])
        if not isinstance(rows, list) or not rows:
            errors.append(f"{relation['id']}: no rows")
            return
        first = rows[0]
        if first.get("payroll") != before:
            errors.append(f"{relation['id']}: first row payroll {first.get('payroll')} != payroll_before {before}")
        for previous, current in zip(rows, rows[1:]):
            expected_payroll = previous.get("payroll", 0) + current.get("delta", 0)
            if current.get("payroll") != expected_payroll:
                errors.append(f"{relation['id']}: step {current.get('step')} payroll {current.get('payroll')} != {expected_payroll}")
        if rows[-1].get("payroll") != after:
            errors.append(f"{relation['id']}: final row payroll {rows[-1].get('payroll')} != payroll_after {after}")
        return
    if kind == "constant_eq":
        value = resolve_path(result, relation["path"])
        if value != relation["value"]:
            errors.append(f"{relation['id']}: {relation['path']}={value!r} != {relation['value']!r}")
        return
    if kind == "sorted_desc":
        rows = resolve_path(result, relation["path"])
        if not isinstance(rows, list):
            errors.append(f"{relation['id']}: not a list")
            return
        values = [row.get(relation["key"]) for row in rows]
        if values != sorted(values, reverse=True):
            errors.append(f"{relation['id']}: rows not sorted desc by {relation['key']}")
        return
    if kind == "row_count":
        rows = resolve_path(result, relation["path"])
        if not isinstance(rows, list) or len(rows) != relation["count"]:
            errors.append(f"{relation['id']}: row count {len(rows) if isinstance(rows, list) else 'n/a'} != {relation['count']}")
        return
    if kind in ("conditional_null", "conditional_non_null"):
        scopes = [(result, result)]
        if "foreach" in relation:
            scopes = [(scope, result) for scope in foreach_scopes(result, relation["foreach"])]
        for scope, root in scopes:
            if not when_matches(relation.get("when"), scope, root):
                continue
            if kind == "conditional_null":
                for path in relation["null_paths"]:
                    value = scoped_path(scope, root, path)
                    if value is not None and value is not MISSING:
                        errors.append(f"{relation['id']}: {path}={value!r} must be null under partial payroll")
                for path in relation.get("bound_paths", []):
                    value = scoped_path(scope, root, path)
                    if value is None or value is MISSING:
                        errors.append(f"{relation['id']}: {path} missing upper bound under partial payroll")
            else:
                for path in relation["paths"]:
                    value = scoped_path(scope, root, path)
                    if value is None or value is MISSING:
                        errors.append(f"{relation['id']}: {path} must be non-null when payroll complete")
        return
    if kind == "years_remaining_schedule":
        for scope in foreach_scopes(result, relation["foreach"]):
            available = scope.get(relation["available_path"])
            tied = [scope.get(path) for path in relation.get("tied_paths", [])]
            years = scope.get(relation["years_path"])
            if available:
                if not isinstance(years, int) or years < 1:
                    errors.append(f"{relation['id']}: available schedule but years_remaining={years!r}")
                    continue
                source = scope.get(relation["positive_source"]) or {}
                positive = sum(1 for value in source.values() if isinstance(value, (int, float)) and value > 0)
                if years != positive:
                    errors.append(f"{relation['id']}: years_remaining={years} != positive salary seasons {positive}")
                if any(value is None for value in tied):
                    errors.append(f"{relation['id']}: available schedule but a tied path is null")
            else:
                if years is not None or any(value is not None for value in tied):
                    errors.append(f"{relation['id']}: unavailable schedule must null years_remaining and tied paths")
        return
    if kind == "mirror_player_rows":
        for players_path, rows_path in relation["pairs"]:
            players = resolve_path(result, players_path)
            rows = resolve_path(result, rows_path)
            if players is MISSING or rows is MISSING:
                errors.append(f"{relation['id']}: {players_path} or {rows_path} missing")
                continue
            names = sorted(str(name) for name in players)
            row_names = sorted(str(row.get("player")) for row in rows if isinstance(row, dict))
            if names != row_names:
                errors.append(f"{relation['id']}: {players_path}={names} but {rows_path} players={row_names}")
        return
    if kind == "hard_cap_violations_subset":
        for scope in foreach_scopes(result, relation["foreach"]):
            violations = scope.get("hard_cap_violations") or []
            hard_cap = str(scope.get("hard_cap") or "")
            for violation in violations:
                if violation not in ("first apron", "second apron"):
                    errors.append(f"{relation['id']}: unknown violation {violation!r}")
                if violation not in hard_cap:
                    errors.append(f"{relation['id']}: violation {violation!r} absent from hard_cap {hard_cap!r}")
        return
    if kind == "checks_have_rules":
        checks = resolve_path(result, relation["path"])
        if not isinstance(checks, list) or not checks:
            errors.append(f"{relation['id']}: checks missing or empty")
            return
        for check in checks:
            if not isinstance(check, dict) or not str(check.get("rule") or "").strip():
                errors.append(f"{relation['id']}: check without a rule name: {check!r}")
        return
    if kind == "bounded":
        for scope in foreach_scopes(result, relation["foreach"]):
            value = scope.get(relation["path"])
            ceiling = scope.get(relation["max_path"])
            if value is None or ceiling is None:
                continue
            if value > ceiling:
                errors.append(f"{relation['id']}: {relation['path']}={value} > {relation['max_path']}={ceiling}")
        return
    if kind == "flow_conservation":
        rows = resolve_path(result, relation["rows_path"])
        if not isinstance(rows, list):
            errors.append(f"{relation['id']}: rows missing")
            return
        outgoing = sorted(str(name) for row in rows for name in (row.get(relation["out_key"]) or []))
        incoming = sorted(str(name) for row in rows for name in (row.get(relation["in_key"]) or []))
        if outgoing != incoming:
            errors.append(f"{relation['id']}: players out {outgoing} != players in {incoming}")
        return
    if kind == "paired_payroll_arithmetic":
        rows = resolve_path(result, relation["rows_path"])
        if not isinstance(rows, list):
            errors.append(f"{relation['id']}: rows missing")
            return
        by_side = {row.get("side"): row for row in rows if isinstance(row, dict)}
        sides = sorted(by_side)
        if len(sides) != 2:
            errors.append(f"{relation['id']}: need exactly two side-tagged rows, got {sides}")
            return
        first, second = by_side[sides[0]], by_side[sides[1]]
        for own, partner in ((first, second), (second, first)):
            expected = own.get("payroll", 0) - own.get("outgoing", 0) + partner.get("outgoing", 0)
            if own.get("payroll_after") != expected:
                errors.append(f"{relation['id']}: {own.get('team')} payroll_after {own.get('payroll_after')} != payroll - outgoing + partner outgoing = {expected}")
        return
    if kind == "side_mirror_player_rows":
        rows = resolve_path(result, relation["rows_path"])
        if not isinstance(rows, list):
            errors.append(f"{relation['id']}: rows missing")
            return
        by_side = {row.get("side"): row for row in rows if isinstance(row, dict)}
        sides = sorted(by_side)
        if len(sides) != 2:
            errors.append(f"{relation['id']}: need exactly two side-tagged rows, got {sides}")
            return
        first, second = by_side[sides[0]], by_side[sides[1]]
        for own, partner in ((first, second), (second, first)):
            own_names = sorted(str(name) for name in (own.get("players") or []))
            partner_incoming = sorted(str(row.get("player")) for row in (partner.get("incoming_player_rows") or []) if isinstance(row, dict))
            if own_names != partner_incoming:
                errors.append(f"{relation['id']}: {own.get('team')} players {own_names} != partner incoming rows {partner_incoming}")
            own_outgoing = sorted(str(row.get("player")) for row in (own.get("outgoing_player_rows") or []) if isinstance(row, dict))
            if own_names != own_outgoing:
                errors.append(f"{relation['id']}: {own.get('team')} players {own_names} != own outgoing rows {own_outgoing}")
        return
    if kind == "side_tags":
        rows = resolve_path(result, relation["rows_path"])
        if not isinstance(rows, list):
            errors.append(f"{relation['id']}: rows missing")
            return
        tags = sorted(row.get("side") for row in rows if isinstance(row, dict))
        if tags != ["team_a", "team_b"]:
            errors.append(f"{relation['id']}: side tags {tags} != ['team_a', 'team_b']")
        return
    if kind == "non_negative_int":
        for path in relation["paths"]:
            value = resolve_path(result, path)
            if not isinstance(value, int) or isinstance(value, bool) or value < 0:
                errors.append(f"{relation['id']}: {path}={value!r} not a non-negative int")
        return
    errors.append(f"unknown relation kind {kind!r}")


def check_surface_contract(result, surface, corpus):
    spec = corpus["surfaces"][surface]
    errors = []
    if not isinstance(result, dict):
        return [f"{surface}: result is not a dict"]
    if result.get("ok") is not True:
        return [f"{surface}: result not ok — {str(result.get('error'))[:120]}"]
    for key in spec["required_on_success"]:
        if key not in result:
            errors.append(f"{surface}: missing required key {key}")
    rows = result.get("rows")
    shape = spec["rows_shape"]
    if shape == "object" and not isinstance(rows, dict):
        errors.append(f"{surface}: rows must be an object")
    if shape == "list" and not isinstance(rows, list):
        errors.append(f"{surface}: rows must be a list")
    if shape == "team_payload":
        if not isinstance(rows, dict) or not isinstance(rows.get("players"), list):
            errors.append(f"{surface}: rows must be a team payload with a players list")
    for key in spec.get("rows_required_keys", []):
        if isinstance(rows, dict) and key not in rows:
            errors.append(f"{surface}: rows missing key {key}")
    if shape == "object":
        for side in ("team_a", "team_b"):
            side_rows = (rows or {}).get(side) or {}
            for key in spec.get("side_required_keys", []):
                if key not in side_rows:
                    errors.append(f"{surface}: rows.{side} missing key {key}")
    if shape == "list":
        for row in rows if isinstance(rows, list) else []:
            for key in spec.get("row_required_keys", []):
                if key not in row:
                    errors.append(f"{surface}: row {row.get('team', '?')} missing key {key}")
    if shape == "team_payload":
        for player in rows.get("players", []) if isinstance(rows, dict) else []:
            for key in spec.get("player_required_keys", []):
                if key not in player:
                    errors.append(f"{surface}: player row missing key {key}")
            for key in spec.get("player_nullable_keys", []):
                if key not in player:
                    errors.append(f"{surface}: player row missing nullable key {key} — nullability must be explicit")
    for path in spec.get("non_null_on_success", []):
        value = resolve_path(result, path)
        values = value if isinstance(value, list) else [value]
        if value is MISSING or any(item is None for item in values):
            errors.append(f"{surface}: {path} must be non-null on success")
    money_spec = corpus["money"]
    for path in spec.get("money_paths", []):
        value = resolve_path(result, path)
        if value is MISSING:
            continue
        values = value if isinstance(value, list) else [value]
        for item in values:
            if item is None:
                continue
            if not isinstance(item, int) or isinstance(item, bool):
                errors.append(f"{surface}: {path}={item!r} is not a JSON integer of {money_spec['unit']}")
                continue
            if item < money_spec["min"] or item > money_spec["max"]:
                errors.append(f"{surface}: {path}={item} outside declared magnitude")
    channel = spec.get("units_channel")
    declared = result.get(channel) or {}
    for column, unit in spec.get("units", {}).items():
        if channel == "units":
            if declared.get(column) != unit:
                errors.append(f"{surface}: units[{column!r}]={declared.get(column)!r} != {unit!r}")
        else:
            entry = declared.get(column)
            if not isinstance(entry, dict) or entry.get("unit") != unit:
                errors.append(f"{surface}: declared_column_semantics[{column!r}] missing unit {unit!r}")
    for relation in spec.get("relations", []):
        check_relation(result, relation, errors)
    return errors


def check_bridge_contract(result, surface, corpus):
    spec = corpus["bridge"][surface]
    errors = []
    if not isinstance(result, dict):
        return [f"bridge/{surface}: result is not a dict"]
    if result.get("ok") is not True:
        return [f"bridge/{surface}: result not ok — {str(result.get('error'))[:120]}"]
    for key in spec["top_level_required"]:
        if key not in result:
            errors.append(f"bridge/{surface}: missing top-level key {key}")
    rows = result.get("rows")
    if spec["rows_shape"] == "list" and not isinstance(rows, list):
        errors.append(f"bridge/{surface}: rows must be a list")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            errors.append(f"bridge/{surface}: non-dict row")
            continue
        for key in spec.get("row_required_keys", []):
            if key not in row:
                errors.append(f"bridge/{surface}: row missing key {key}")
    for relation in spec.get("relations", []):
        check_relation(result, relation, errors)
    return errors


def check_invalid_input(result, example):
    errors = []
    if not isinstance(result, dict):
        return [f"{example['surface']}/{example['name']}: result not a dict"]
    if result.get("ok") is not False:
        errors.append(f"{example['surface']}/{example['name']}: expected ok=False, got {result.get('ok')!r}")
    needle = example["error_contains"]
    if needle not in str(result.get("error") or ""):
        errors.append(f"{example['surface']}/{example['name']}: error {str(result.get('error'))[:140]!r} lacks {needle!r}")
    return errors
