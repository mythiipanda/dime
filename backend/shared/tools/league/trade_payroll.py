from datetime import date
from typing import Any

from ...contracts import canonical_team_abbr
from ..cap_rules import FROZEN_PICK_OFFSET as _CAP_FROZEN_PICK_OFFSET, transition_matching_state
from .cba_cap import (
    _allowed_incoming,
    _hard_cap_consequences,
    _matching_election,
    _operative_match_rule,
    _outgoing_needed,
    _used_expanded_matching,
)
from .payroll_bounds import bounded_apron_state, payroll_rule_state


def partial_matching_context(season: str, evaluation_day: date,
                             in_total: int, out_total: int,
                             pay_before: int, pay_after: int,
                             lines: dict[str, Any], partial: bool,
                             team: str, outgoing_player_count: int) -> dict[str, Any]:
    state = bounded_apron_state(pay_after, lines, partial)
    room_before = max(0, int(lines["cap"]) - pay_before)
    transition = transition_matching_state(
        season, evaluation_day, in_total, out_total,
        state["over_apron1"] is True)
    percent = int(transition["apron_match_percent"])
    over_first = state["over_apron1"] is True
    allow, rule = _allowed_incoming(
        out_total, over_first, room_before, season=season, lines=lines,
        apron_match_percent=percent)
    needed = _outgoing_needed(
        in_total, over_first, room_before, season=season, lines=lines,
        apron_match_percent=percent)
    cushion = 0 if over_first else 250_000
    expanded = _used_expanded_matching(
        in_total, out_total, room_before, cushion=cushion)
    if transition["applicable"]:
        expanded = False
    election = _matching_election(
        in_total, out_total, room_before, cushion,
        outgoing_player_count, expanded,
        transition_tpe=bool(transition["applicable"]))
    rule = _operative_match_rule(rule, election)
    hard_cap = _hard_cap_consequences(
        team.upper(), pay_after, aggregates=outgoing_player_count > 1,
        expanded_matching=expanded, lines=lines)
    return {"state": state, "room_before": room_before,
            "transition": transition, "allow": allow, "rule": rule,
            "needed": needed, "expanded": expanded, "election": election,
            "hard_cap": hard_cap,
            "rule_state": payroll_rule_state(pay_after, lines, partial)}


def trade_tpe_creation(outgoing_count: int, out_eff: int, in_total: int,
                       pay_before: int, pay_after: int,
                       state_after: dict[str, Any],
                       lines: dict[str, Any]) -> dict[str, Any] | None:
    if not (outgoing_count == 1 and out_eff > in_total
            and pay_before > lines["cap"] and pay_after > lines["cap"]
            and state_after["over_apron1"] is not True):
        return None
    amount = out_eff - in_total
    return {
        "amount": amount,
        "expiry": "one year from the trade execution date",
        "condition": ("would generate only if this construction is executed as a "
                      "non-simultaneous trade; a simultaneous execution forfeits the exception"),
        "copy": (f"If executed as a non-simultaneous trade, this construction would generate "
                 f"a ${amount / 1_000_000:.1f}M trade exception expiring one year from the "
                 f"execution date. Executed simultaneously, it generates nothing."),
        **({"payroll_rule_state": "unknown_partial_payroll",
            "condition_state": "conditional_on_unknown_first_apron_status"}
           if state_after["over_apron1"] is None else {}),
    }


def context_values(context: dict[str, Any]) -> tuple[Any, ...]:
    return (context["state"], context["room_before"], context["transition"],
            context["allow"], context["rule"], context["needed"],
            context["expanded"], context["election"], context["hard_cap"],
            context["rule_state"])


_STEPIEN_WINDOW = 7
_FROZEN_PICK_OFFSET = _CAP_FROZEN_PICK_OFFSET + 1


def _frozen_pick_issues(team: str, picks_out: list[dict[str, Any]],
                        season_start: int | None) -> list[str]:
    if not season_start:
        return []
    frozen_year = season_start + _FROZEN_PICK_OFFSET
    return [f"{team}'s {frozen_year} first-round pick is frozen above "
            "the second apron"
            for pick in picks_out
            if not pick["swap"] and pick["round"] == 1
            and pick["year"] == frozen_year]


def _apron2_issues(team: str, aggregates: bool, cash_out: int,
                   picks_out: list[dict[str, Any]],
                   season_start: int | None) -> list[str]:
    issues: list[str] = []
    if aggregates:
        issues.append(f"{team} cannot aggregate outgoing salaries above "
                      "the second apron")
    if cash_out:
        issues.append(f"{team} cannot send cash above the second apron")
    issues.extend(_frozen_pick_issues(team, picks_out, season_start))
    return issues


def _matching_issue(team: str, salary_fit: bool, active_tpes: list[dict[str, Any]],
                    in_total: int, allow: int, rule: str) -> list[str]:
    if salary_fit:
        return []
    if active_tpes:
        return [f"{team} takes back too much; traded player exceptions "
                "cannot be combined with player salary or each other "
                "for one acquisition"]
    return [f"{team} takes back too much "
            f"(${in_total:,} vs ${allow:,} allowed under {rule})"]


def _future_pick_issues(team: str, picks_out: list[dict[str, Any]],
                        season_start: int | None) -> list[str]:
    if not season_start:
        return []
    return [f"{team} cannot trade a {pick['year']} pick - more than "
            "7 drafts out"
            for pick in picks_out
            if pick["year"] > season_start + _STEPIEN_WINDOW]


def _side_movement(team: str, moves: list[dict[str, Any]],
                   cash_moves: list[dict[str, Any]]) -> tuple[int, int, list[dict[str, Any]], list[dict[str, Any]]]:
    cash_out = sum(cash["amount"] for cash in cash_moves
                   if canonical_team_abbr(cash["from"]) == team)
    cash_in = sum(cash["amount"] for cash in cash_moves
                  if canonical_team_abbr(cash["to"]) == team)
    picks_out = [pick for move in moves
                 if canonical_team_abbr(move["from"]) == team
                 for pick in move["picks"]]
    picks_in = [pick for move in moves
                if canonical_team_abbr(move["to"]) == team
                for pick in move["picks"]]
    return cash_out, cash_in, picks_out, picks_in

