from typing import Any

APRON_LABELS = ("first apron", "second apron")

VERDICT_TEAM_KEYS = (
    "team",
    "payroll_after",
    "outgoing_matching",
    "matching_margin",
    "matching_failed",
    "aggregates",
    "cap_room_after",
    "tax_room_after",
    "apron1_room",
    "apron2_room",
    "hard_cap_lines",
)


def _num(value: Any) -> float | int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and value == value and value not in (float("inf"), float("-inf")):
        return value
    return None


def _first_num(row: dict[str, Any], *keys: str) -> float | int | None:
    for key in keys:
        value = _num(row.get(key))
        if value is not None:
            return value
    return None


def _text(value: Any) -> str | None:
    return value if isinstance(value, str) and value.strip() else None


def _string_list(value: Any) -> list[str]:
    return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []


def _cap_lines(meta: Any) -> dict[str, Any] | None:
    if not isinstance(meta, dict):
        return None
    raw = meta.get("cap_lines")
    if not isinstance(raw, dict):
        return None
    cap = _num(raw.get("cap"))
    tax = _num(raw.get("tax"))
    apron1 = _num(raw.get("apron1"))
    apron2 = _num(raw.get("apron2"))
    if cap is None or tax is None or apron1 is None or apron2 is None:
        return None
    return {"cap": cap, "tax": tax, "apron1": apron1, "apron2": apron2}


def _hard_cap_aprons(value: Any) -> list[str]:
    text = _text(value)
    if not text:
        return []
    return [part.strip() for part in text.split("+") if part.strip() in APRON_LABELS]


def _declared_causes(row: dict[str, Any]) -> dict[str, list[str]]:
    raw = row.get("hard_cap_causes")
    out: dict[str, list[str]] = {}
    if not isinstance(raw, dict):
        return out
    for apron, value in raw.items():
        causes = [cause for cause in _string_list(value) if cause]
        if causes:
            out[apron] = causes
    return out


def _inferred_causes(row: dict[str, Any], apron: str, aggregates: bool) -> list[str]:
    causes: list[str] = []
    if apron == "first apron" and row.get("expanded_required") is True:
        causes.append("expanded salary matching")
    if apron == "second apron" and (row.get("aggregates") is True or aggregates):
        causes.append("aggregation")
    cash_out = _num(row.get("cash_out"))
    if apron == "second apron" and cash_out is not None and cash_out > 0:
        causes.append("sending cash")
    return causes


def _finish_team(entry: dict[str, Any], row: dict[str, Any], hard_cap: str | None,
                 cap_lines: dict[str, Any] | None) -> None:
    outgoing_matching = _first_num(row, "outgoing_matching", "outgoing", "out")
    entry["outgoing_matching"] = outgoing_matching
    incoming = entry.get("_incoming")
    allowed_incoming = entry.get("_allowed_incoming")
    if (incoming is not None and allowed_incoming is not None
            and row.get("payroll_rule_state") != "unknown_partial_payroll"):
        entry["matching_margin"] = allowed_incoming - incoming
    else:
        entry["matching_margin"] = None
    payroll_after = entry["payroll_after"]
    payroll_known = _first_num(row, "payroll_after_known")
    if payroll_known is None:
        payroll_known = payroll_after
    partial = (row.get("amount_unknown") is True
               or row.get("payroll_rule_state") == "unknown_partial_payroll"
               or (payroll_after is None and payroll_known is not None))
    if partial:
        entry["payroll_after_known"] = payroll_known
        entry["payroll_after_upper_bound"] = row.get("payroll_after_upper_bound")
    declared_keys = {
        "cap_room_after": "cap_room_after",
        "tax_room_after": "tax_room_after",
        "apron1_room": "room_apron1",
        "apron2_room": "room_apron2",
    }
    for key, line_key in (("cap_room_after", "cap"), ("tax_room_after", "tax"),
                          ("apron1_room", "apron1"), ("apron2_room", "apron2")):
        declared = _num(row.get(declared_keys[key]))
        if cap_lines is None or payroll_after is None:
            entry[key] = None
        elif declared is not None:
            entry[key] = declared
        else:
            entry[key] = cap_lines[line_key] - payroll_after
        if partial and cap_lines is not None and payroll_known is not None:
            declared_upper = _num(row.get(declared_keys[key] + "_upper_bound"))
            entry[key + "_upper_bound"] = (declared_upper if declared_upper is not None
                                           else cap_lines[line_key] - payroll_known)
    lines: list[dict[str, Any]] = []
    payroll_basis = payroll_after if payroll_after is not None else (payroll_known if partial else None)
    if cap_lines is not None and payroll_basis is not None:
        violation_state = row.get("hard_cap_violation_state")
        violations_unknown = row.get("hard_cap_violations") is None or violation_state == "unknown_partial_payroll"
        violations = set(_string_list(row.get("hard_cap_violations")))
        declared = _declared_causes(row)
        for apron in _hard_cap_aprons(hard_cap):
            amount = cap_lines["apron1"] if apron == "first apron" else cap_lines["apron2"]
            room = amount - payroll_after if payroll_after is not None else None
            causes = declared.get(apron)
            if causes is None:
                causes = _inferred_causes(row, apron, entry["aggregates"])
            violated = None if violations_unknown else (apron in violations if violations else room is not None and room < 0)
            line: dict[str, Any] = {
                "apron": apron,
                "amount": amount,
                "room": room,
                "violated": violated,
            }
            if room is None:
                line["room_upper_bound"] = amount - payroll_basis
            if causes:
                line["causes"] = causes
            lines.append(line)
    entry["hard_cap_lines"] = lines


def _trade_check_sides(rows: Any) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if isinstance(rows, dict):
        side_a = rows.get("team_a")
        side_b = rows.get("team_b")
        return (side_a if isinstance(side_a, dict) else None,
                side_b if isinstance(side_b, dict) else None)
    if isinstance(rows, list):
        entries = [row for row in rows if isinstance(row, dict)]
        side_a = next((row for row in entries if row.get("side") == "team_a"), None)
        side_b = next((row for row in entries if row.get("side") == "team_b"), None)
        if side_a is None and side_b is None and len(entries) >= 2:
            side_a, side_b = entries[0], entries[1]
        return side_a, side_b
    return None, None


def _simple_matching_failed(incoming: float | int | None,
                            allowed_incoming: float | int | None,
                            rule_state: Any) -> bool | None:
    if incoming is None or allowed_incoming is None:
        return None if rule_state == "unknown_partial_payroll" else False
    if incoming > allowed_incoming:
        return True
    return None if rule_state == "unknown_partial_payroll" else False


def _check_team(side: dict[str, Any], other: dict[str, Any],
                cap_lines: dict[str, Any] | None) -> dict[str, Any]:
    outgoing = _first_num(side, "outgoing", "out")
    incoming = _first_num(other, "outgoing", "out")
    payroll = _num(side.get("payroll"))
    payroll_after = None
    if payroll is not None:
        payroll_after = _num(side.get("payroll_after"))
        if payroll_after is None and outgoing is not None and incoming is not None:
            payroll_after = payroll - outgoing + incoming
    allowed_incoming = _first_num(side, "allowed_incoming", "allowed_in")
    players_out = _string_list(side.get("players"))
    entry: dict[str, Any] = {
        "team": str(side.get("team") or ""),
        "payroll_after": payroll_after,
        "matching_failed": _simple_matching_failed(
            incoming, allowed_incoming, side.get("payroll_rule_state")),
        "aggregates": len(players_out) > 1,
        "_incoming": incoming,
        "_allowed_incoming": allowed_incoming,
    }
    _finish_team(entry, side, _text(side.get("hard_cap")), cap_lines)
    return entry


def _legality_team(row: dict[str, Any], cap_lines: dict[str, Any] | None) -> dict[str, Any]:
    incoming = _num(row.get("incoming"))
    allowed_incoming = _num(row.get("allowed_incoming"))
    entry: dict[str, Any] = {
        "team": str(row.get("team") or ""),
        "payroll_after": _num(row.get("payroll_after")),
        "matching_failed": (row.get("matching_ok") is False
                            if row.get("matching_ok") is not None else None),
        "aggregates": row.get("aggregates") is True,
        "_incoming": incoming,
        "_allowed_incoming": allowed_incoming,
    }
    _finish_team(entry, row, _text(row.get("hard_cap")), cap_lines)
    return entry


def _decisive_margin(teams: list[dict[str, Any]], rows_meta: list[dict[str, Any]],
                     legal: bool | None) -> dict[str, Any] | None:
    candidates: list[dict[str, Any]] = []
    for entry, meta in zip(teams, rows_meta):
        incoming = meta.get("incoming")
        allowed_incoming = meta.get("allowed_incoming")
        margin = entry.get("matching_margin")
        if incoming is not None and allowed_incoming is not None and margin is not None:
            if margin >= 0 or entry["matching_failed"] is True:
                candidates.append({
                    "team": entry["team"],
                    "rule": "salary matching",
                    "incoming": incoming,
                    "allowed_incoming": allowed_incoming,
                    "margin": margin,
                })
        payroll_after = entry["payroll_after"]
        for line in entry["hard_cap_lines"]:
            amount = line.get("amount")
            room = line.get("room")
            apron = line.get("apron")
            if amount is None or room is None or payroll_after is None or not apron:
                continue
            causes = line.get("causes") or []
            if not causes and line.get("violated") is not True and meta.get("hard_cap") != apron:
                continue
            candidate: dict[str, Any] = {
                "team": entry["team"],
                "rule": f"{apron} hard cap",
                "payroll_after": payroll_after,
                "line": amount,
                "margin": room,
            }
            if causes:
                candidate["causes"] = causes
            candidates.append(candidate)
    if not candidates:
        return None
    negative = [c for c in candidates if (c.get("margin") or 0) < 0]
    if not negative and legal is not True:
        return None
    pool = negative if negative else candidates

    def distance(candidate: dict[str, Any]) -> float:
        margin = candidate.get("margin")
        return abs(margin) if isinstance(margin, (int, float)) else float("inf")

    best = pool[0]
    for candidate in pool[1:]:
        if distance(candidate) < distance(best):
            best = candidate
    return best


def build_trade_verdict(tool: str, rows: Any, meta: Any, legal: Any) -> dict[str, Any] | None:
    cap_lines = _cap_lines(meta)
    teams: list[dict[str, Any]] = []
    rows_meta: list[dict[str, Any]] = []
    if tool == "get_trade_check":
        side_a, side_b = _trade_check_sides(rows)
        if side_a is None or side_b is None:
            return None
        for side, other in ((side_a, side_b), (side_b, side_a)):
            entry = _check_team(side, other, cap_lines)
            teams.append(entry)
            rows_meta.append({
                "incoming": entry.pop("_incoming"),
                "allowed_incoming": entry.pop("_allowed_incoming"),
                "hard_cap": _text(side.get("hard_cap")),
            })
    elif tool == "get_trade_legality":
        if not isinstance(rows, list) or not rows:
            return None
        for row in rows:
            if not isinstance(row, dict):
                return None
            entry = _legality_team(row, cap_lines)
            teams.append(entry)
            rows_meta.append({
                "incoming": entry.pop("_incoming"),
                "allowed_incoming": entry.pop("_allowed_incoming"),
                "hard_cap": _text(row.get("hard_cap")),
            })
    else:
        return None
    if any(not entry["team"] for entry in teams):
        return None
    margin = _decisive_margin(teams, rows_meta, legal if isinstance(legal, bool) else None)
    return {"teams": teams, "decisive_margin": margin}
