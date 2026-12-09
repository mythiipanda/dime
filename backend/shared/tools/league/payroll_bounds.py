from typing import Any


def sum_semantics(unknown_count: int) -> str:
    return "known_amounts_partial_sum" if unknown_count else "exact"


def amount_unknown_count(rows: list[dict]) -> int:
    return sum(1 for row in rows if row.get("amount_unknown"))


def payroll_amount_status(players: list[dict], dead: list[dict]) -> dict[str, Any]:
    roster_unknown = amount_unknown_count(players)
    dead_unknown = amount_unknown_count(dead)
    unknown = roster_unknown + dead_unknown
    return {"amount_unknown": bool(unknown),
            "unknown_amount_count": unknown,
            "roster_unknown_amount_count": roster_unknown,
            "dead_unknown_amount_count": dead_unknown,
            "payroll_semantics": sum_semantics(unknown),
            "roster_payroll_semantics": sum_semantics(roster_unknown),
            "dead_money_semantics": sum_semantics(dead_unknown)}


def room_amount_fields(key: str, upper_bound: int, partial: bool) -> dict[str, Any]:
    if not partial:
        return {key: upper_bound}
    return {key: None, key + "_upper_bound": upper_bound}


def threshold_state(total: int, line: int, partial: bool) -> bool | None:
    if total > line:
        return True
    if partial:
        return None
    return False


def bounded_apron_state(payroll_known: int, lines: dict[str, Any],
                        partial: bool) -> dict[str, Any]:
    return {
        "over_tax": threshold_state(payroll_known, int(lines["tax"]), partial),
        "over_apron1": threshold_state(payroll_known, int(lines["apron1"]), partial),
        "over_apron2": threshold_state(payroll_known, int(lines["apron2"]), partial),
        **room_amount_fields("room_apron1", int(lines["apron1"]) - payroll_known, partial),
        **room_amount_fields("room_apron2", int(lines["apron2"]) - payroll_known, partial),
    }


def payroll_amount_fields(key: str, known: int, partial: bool) -> dict[str, Any]:
    if partial:
        return {key: None, key + "_known": known, key + "_upper_bound": None}
    return {key: known, key + "_known": known, key + "_upper_bound": known}


def payroll_rule_state(payroll_known: int, lines: dict[str, Any],
                       partial: bool) -> str:
    if not partial or payroll_known > int(lines["apron2"]):
        return "exact"
    return "unknown_partial_payroll"


def payroll_truth_fields(before_key: str, before_known: int,
                         after_key: str, after_known: int,
                         status: dict[str, Any], lines: dict[str, Any]
                         ) -> dict[str, Any]:
    partial = bool(status.get("amount_unknown"))
    return {**status,
            **payroll_amount_fields(before_key, before_known, partial),
            **payroll_amount_fields(after_key, after_known, partial),
            "payroll_rule_state": payroll_rule_state(
                after_known, lines, partial)}


def apron_state_row_fields(state_before: dict[str, Any],
                           state_after: dict[str, Any]) -> dict[str, Any]:
    out = {"over_apron1": state_after["over_apron1"],
           "over_apron2": state_after["over_apron2"],
           "room_apron1": state_after["room_apron1"],
           "room_apron2": state_after["room_apron2"],
           "over_apron1_before": state_before["over_apron1"],
           "over_apron2_before": state_before["over_apron2"],
           "room_apron1_before": state_before["room_apron1"],
           "room_apron2_before": state_before["room_apron2"]}
    for key in ("room_apron1_upper_bound", "room_apron2_upper_bound"):
        if key in state_after:
            out[key] = state_after[key]
    for key in ("room_apron1_upper_bound", "room_apron2_upper_bound"):
        if key in state_before:
            out[key.replace("_upper_bound", "_before_upper_bound")] = state_before[key]
    return out


def team_payroll_row_fields(before_key: str, before_known: int,
                            after_key: str, after_known: int,
                            status: dict[str, Any], lines: dict[str, Any],
                            state_before: dict[str, Any],
                            state_after: dict[str, Any]) -> dict[str, Any]:
    return {**payroll_truth_fields(before_key, before_known, after_key,
                                   after_known, status, lines),
            **apron_state_row_fields(state_before, state_after)}


def hard_cap_violation_fields(violations: list[str], unknown: bool) -> dict[str, Any]:
    if unknown:
        return {"hard_cap_violations": None,
                "hard_cap_violations_lower_bound": list(violations),
                "hard_cap_violation_state": "unknown_partial_payroll",
                "hard_cap_trigger_state": "unknown_partial_payroll",
                "hard_cap_nonviolation_provable": False}
    return {"hard_cap_violations": list(violations),
            "hard_cap_violation_state": "exact",
            "hard_cap_trigger_state": "exact",
            "hard_cap_nonviolation_provable": not violations}

