import re as _re
from datetime import date
from typing import Any

from langchain_core.tools import tool

from ...contracts import canonical_team_abbr, normalize_name
from ._helpers import _owned_connection, _pkg, declare_money
from .cap_sheet import (
    _cap_hold_payload,
    _cap_room_charge_inputs,
    _charge_players,
    _hold_inclusion,
    _roster_charge,
    cap_lines_for_season,
    exception_amounts_for_season,
)
from .payroll_bounds import (
    bounded_apron_state as _bounded_apron_state,
    hard_cap_violation_fields as _hard_cap_violation_fields,
    payroll_amount_fields as _payroll_amount_fields,
    payroll_amount_status as _payroll_amount_status,
    payroll_rule_state as _payroll_rule_state,
    room_amount_fields as _room_amount_fields,
)
from .cba_cap import (
    SalaryColumnError,
    _locate_player_team,
    _match_trade_players,
    _payroll,
    _payroll_source,
    _salary_date,
)
from ..cap_rules import (
    allowed_incoming as _allowed_incoming,
    cba_restrictions as _scenario_restrictions,
    hard_cap_consequences as _hard_cap_consequences,
    matching_election as _matching_election,
    operative_match_rule as _operative_match_rule,
    parse_league_evaluation_date as _parse_evaluation_date,
    payroll_proxy_meta as _payroll_proxy_meta,
    roster_issues as _roster_issues,
    scenario_trace,
    transition_matching_state as _transition_matching_state,
    transition_tpe_active as _transition_tpe_active,
    used_expanded_matching as _used_expanded_matching,
)
from ..hard_cap_fsm import evaluate_hard_cap_transition
from ..signing_contract_rules import initial_exception_state
from ..signing_rules import (
    SIGNING_MECHANISMS,
    SIGNING_PROXY_DISCLOSURE,
    SIGNING_VALIDATION_VERSION,
    WAREHOUSE_EXCEPTION_AMOUNT_BASIS,
    consume_signing_exception,
    validate_signing,
)
from .._core import coerce_team_id, team_error_message
from .trade_value import _trade_guard_vintage_error, _trade_unknown_message
from .waivers import WAIVER_BASIS, player_contract_tail, resolve_waiver_timing, waiver_move

_AMOUNT_RE = _re.compile(r"^\$?([\d,]+(?:\.\d+)?)\s*([mMkK])?$")
_SPLIT_RE = _re.compile(r"(?<!\d),(?!\d)|(?<=\d),(?=\s*\D)")

def _parse_amount(text: str) -> int | None:
    m = _AMOUNT_RE.fullmatch(str(text).strip())
    if not m:
        return None
    value = float(m.group(1).replace(",", ""))
    suffix = (m.group(2) or "").lower()
    if suffix == "m":
        value *= 1_000_000
    elif suffix == "k":
        value *= 1_000
    return int(round(value))


_SIGNING_EXTRAS_RE = _re.compile(r"^(?P<amount>[^\[]*?)\s*(?:\[(?P<extras>[^\]]*)\])?$")


def _parse_signing_extras(text: str) -> tuple[dict[str, Any], list[str]]:
    extras: dict[str, Any] = {}
    bad: list[str] = []
    for part in [p.strip() for p in str(text or "").split(";") if p.strip()]:
        low = part.lower()
        if low in SIGNING_MECHANISMS:
            extras["mechanism"] = low
        elif low.startswith("years="):
            try:
                years = int(low.split("=", 1)[1])
                if years < 1:
                    raise ValueError
                extras["years"] = years
            except ValueError:
                bad.append(part)
        elif low.startswith("prior="):
            extras["prior_team"] = part.split("=", 1)[1].strip()
        elif low.startswith("psalary="):
            amount = _parse_amount(part.split("=", 1)[1])
            if amount is None:
                bad.append(part)
            else:
                extras["prior_salary"] = amount
        else:
            bad.append(part)
    return extras, bad


def _parse_signings(text: str) -> tuple[list[dict[str, Any]], list[str]]:
    signings: list[dict[str, Any]] = []
    bad: list[str] = []
    for item in [x.strip() for x in _SPLIT_RE.split(str(text or "")) if x.strip()]:
        name, amount_text = (item.split("=", 1) + [""])[:2] if "=" in item else ("", item)
        m = _SIGNING_EXTRAS_RE.fullmatch(amount_text.strip())
        if m is None:
            bad.append(item)
            continue
        amount = _parse_amount(m.group("amount"))
        extras, extra_bad = _parse_signing_extras(m.group("extras") or "")
        bad.extend(f"{item} ({part})" for part in extra_bad)
        if amount is None:
            bad.append(item)
        else:
            signings.append({"name": str(name).strip()
                             or f"${amount / 1_000_000:g}M signing",
                             "amount": amount, **extras})
    return signings, bad


def _prior_season_salary(con: Any, player: str, season: str) -> int | None:
    try:
        start = int(str(season)[:4]) - 1
    except (ValueError, TypeError):
        return None
    col = f"SALARY_{start}_{str(start + 1)[-2:]}"
    try:
        cols = {r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()}
    except Exception:
        return None
    if col not in cols:
        return None
    like = "%" + "%".join(str(player).split()[:2]) + "%"
    try:
        row = con.execute(
            f'SELECT "{col}" FROM silver_salaries WHERE PLAYER_NAME ILIKE ? '
            f'AND "{col}" IS NOT NULL LIMIT 1', [like]).fetchone()
    except Exception:
        return None
    if row is None or row[0] is None:
        return None
    return int(row[0])


def _legacy_move_delta(move: dict[str, Any]) -> int:
    amount = int(move.get("amount") or 0)
    return -amount if move.get("kind") in ("trade_out", "waive") else amount


def _merge_cap_labels(*values: str) -> str:
    merged: list[str] = []
    for value in values:
        for part in str(value or "").split("+"):
            if part and part not in merged:
                merged.append(part)
    return "+".join(merged)


def _legacy_hold_active_in_baseline(row: dict[str, Any]) -> bool:
    if "active_in_baseline" in row:
        return bool(row.get("active_in_baseline"))
    return str(row.get("scenario_dependency") or "active_expired_contract") != "option_decision_required"


def _pending_option_signing_error(hold_rows: list[dict[str, Any]],
                                  sign_rows: list[dict[str, Any]]) -> str | None:
    hold_index = {normalize_name(row.get("player") or row.get("PLAYER_NAME")): row
                  for row in hold_rows if row.get("player") or row.get("PLAYER_NAME")}
    for sign_row in sign_rows:
        name = sign_row["name"]
        row = hold_index.get(normalize_name(name))
        if row is None:
            continue
        if (str(row.get("scenario_dependency") or "") == "option_decision_required"
                and not _legacy_hold_active_in_baseline(row)):
            player = str(row.get("player") or row.get("PLAYER_NAME") or name)
            fa_type = str(row.get("fa_type") or row.get("FA_TYPE") or "").lower()
            requirement = ("the early termination option to be exercised"
                           if fa_type == "early_termination" else
                           "a prior option decision decline")
            return (f"signing {player} requires {requirement}; "
                    "the option salary is still committed")
    return None


def _partial_signing_validation(validation: dict[str, Any],
                                lines: dict[str, Any]) -> dict[str, Any]:
    out = dict(validation)
    post_known = int(out.get("post_move_payroll") or 0)
    rule_exact = post_known > int(lines["apron2"])
    out.update(_payroll_amount_fields("post_move_payroll", post_known, True))
    trigger = str(out.get("hard_cap_trigger") or "")
    apron_key = "apron2" if trigger == "second apron" else "apron1"
    room_upper = int(lines[apron_key]) - post_known
    out["post_move_apron_room"] = None
    out["post_move_apron_room_upper_bound"] = room_upper
    if rule_exact:
        out["payroll_rule_state"] = "exact"
        return out
    out["payroll_rule_state"] = "unknown_partial_payroll"
    blocking = list(out.get("blocking_issues") or [])
    payroll_dependent = any(marker in " ".join(blocking).lower()
                            for marker in ("cap room", "hard cap", "apron", "payroll", "operating mode"))
    certain_hardcap_violation = bool(out.get("hard_cap_violations"))
    if out.get("legal") is True or (out.get("legal") is False and payroll_dependent
                                    and not certain_hardcap_violation):
        if blocking and payroll_dependent:
            out["possible_blocking_issues"] = blocking
            out["blocking_issues"] = []
        out["legal"] = None
        out["outcome"] = "unknown"
        out["legality_confidence"] = "unknown"
        out["exception_use"] = None
        out["legal_candidates_lower_bound"] = list(out.get("legal_candidates") or [])
        out["legal_candidates"] = []
        out["mechanism_selected"] = None
        unresolved = list(out.get("unresolved_dependencies") or [])
        unresolved.append({"dependency": "payroll_amounts",
                           "key": "unknown_roster_salary_amounts",
                           "state": "unknown"})
        out["unresolved_dependencies"] = unresolved
    out["hard_cap_trigger_state"] = "unknown_partial_payroll"
    out.update(_hard_cap_violation_fields(
        list(out.get("hard_cap_violations") or []), True))
    return out


def _validate_legacy_signings(team: str, moves: list[dict[str, Any]],
                              pay_before: int,
                              lines: dict[str, Any],
                              season: str,
                              team_salary_before: int | None = None,
                              hold_rows: list[dict[str, Any]] | None = None,
                              exception_amounts: dict[str, int] | None = None,
                              payroll_partial: bool = False) -> dict[str, Any]:
    state = initial_exception_state(None)
    active_hard_caps: list[str] = []
    validations: list[dict[str, Any]] = []
    blocking: list[str] = []
    advisory: list[str] = []
    triggers: list[str] = []
    running = int(pay_before)
    running_team_salary = int(pay_before if team_salary_before is None else team_salary_before)
    lines = dict(lines)
    hold_index = {normalize_name(row.get("player") or row.get("PLAYER_NAME")): row
                  for row in list(hold_rows or [])
                  if (row.get("player") or row.get("PLAYER_NAME"))
                  and _legacy_hold_active_in_baseline(row)}
    extinguished_holds: set[str] = set()
    for move_index, move in enumerate(moves):
        if move.get("kind") != "signing":
            delta = _legacy_move_delta(move)
            running += delta
            running_team_salary += delta
            continue
        hold = hold_index.get(normalize_name(move.get("player")))
        validation_team_salary = running_team_salary
        if hold is not None and normalize_name(hold.get("player")) not in extinguished_holds:
            validation_team_salary -= int(hold.get("cap_hold") or 0)
        raw_signing: dict[str, Any] = {
            "kind": "signing", "player": move.get("player"),
            "amount": move.get("amount"),
            "mechanism": str(move.get("mechanism") or "auto")}
        for key in ("years", "prior_team", "prior_salary", "free_agent_status"):
            if move.get(key) is not None:
                raw_signing[key] = move[key]
        validation = validate_signing(
            raw_signing,
            team=team, payroll_before=running, lines=lines,
            exception_state=state, active_hard_caps=active_hard_caps,
            season=season, team_salary_before=validation_team_salary,
            exception_amounts=exception_amounts or {},
            exception_amounts_source=WAREHOUSE_EXCEPTION_AMOUNT_BASIS)
        if payroll_partial:
            validation = _partial_signing_validation(validation, lines)
        validation["move_index"] = move_index
        move["validation"] = validation
        validations.append(validation)
        player = str(validation.get("player") or "signing")
        blocking.extend(f"{player}: {issue}" for issue in validation["blocking_issues"])
        advisory.extend(f"{player}: {issue}" for issue in validation["advisory_issues"])
        if validation["hard_cap_trigger"]:
            triggers.append(validation["hard_cap_trigger"])
        if validation["legal"]:
            state = consume_signing_exception(state, validation)
            if validation["hard_cap_trigger"]:
                transition = evaluate_hard_cap_transition(
                    active_hard_caps, validation["hard_cap_trigger"],
                    int(validation["post_move_payroll"]), lines)
                active_hard_caps = list(transition["active_hard_caps_after"])
        amount = int(move.get("amount") or 0)
        running += amount
        running_team_salary += amount
        hold = hold_index.get(normalize_name(move.get("player")))
        if hold is not None:
            key = normalize_name(hold.get("player"))
            if key not in extinguished_holds:
                extinguished_holds.add(key)
                running_team_salary -= int(hold.get("cap_hold") or 0)
    if validations:
        advisory.append(
            "comma-string signings are grouped inputs: undeclared mechanisms validate as auto and undeclared terms as one-year; caller chronological ordering cannot be represented")
    return {"validations": validations, "state": state, "blocking": blocking,
            "advisory": advisory, "hard_cap": _merge_cap_labels(*triggers)}


def _trade_matching_result(team: str, trade_names: list[str],
                           in_names: list[str], trade_total: int,
                           in_total: int, pay_after: int,
                           state_after: dict[str, Any], room_before: int,
                           season: str, evaluation_day: date | None,
                           lines: dict[str, Any], payroll_partial: bool = False) -> tuple[dict[str, Any], str, list[str]]:
    aggregates = len(trade_names) > 1
    cushion = 0 if state_after["over_apron1"] is True else 250_000
    transition = _transition_matching_state(
        season, evaluation_day, in_total, trade_total,
        state_after["over_apron1"] is True)
    expanded_matching = _used_expanded_matching(
        in_total, trade_total, room_before, cushion=cushion)
    if transition["applicable"]:
        expanded_matching = False
    election = _matching_election(
        in_total, trade_total, room_before, cushion,
        len(trade_names), expanded_matching,
        transition_tpe=bool(transition["applicable"]))
    consequence = _hard_cap_consequences(
        team.upper(), pay_after, aggregates=aggregates,
        expanded_matching=expanded_matching, lines=lines)
    hard_cap = consequence["hard_cap"]
    rule_exact = not payroll_partial or pay_after > int(lines["apron2"])
    issues = list(consequence["issues"])
    possible_issues = ([] if rule_exact else
                       ["hard-cap consequences depend on unknown salary amounts"]
                       if not issues else [])
    hardcap_fields = _hard_cap_violation_fields(
        list(consequence["violations"]), not rule_exact)
    if state_after["over_apron2"] is True and aggregates:
        issues.append("cannot aggregate salaries above the second apron")
        matching = {"incoming": in_total, "outgoing": trade_total,
                    "legal": False, "match_rule": "no aggregation (above the second apron)",
                    "allowed_incoming": 0, **election, **hardcap_fields}
        return matching, hard_cap, issues
    allow, rule = _allowed_incoming(
        trade_total, state_after["over_apron1"] is True, room_before,
        season=season, lines=lines,
        apron_match_percent=int(transition["apron_match_percent"]))
    rule = _operative_match_rule(rule, election)
    fits_lenient = in_total <= allow
    matching = {"incoming": in_total, "outgoing": trade_total,
                "allowed_incoming": allow, "match_rule": rule,
                "legal": fits_lenient if rule_exact else (
                    False if not fits_lenient else None), **election,
                "payroll_rule_state": "exact" if rule_exact else "unknown_partial_payroll",
                **hardcap_fields}
    if possible_issues:
        matching["possible_issues"] = possible_issues
    if not fits_lenient:
        issues.append(
            f"{team.upper()} takes back too much "
            f"(${in_total:,} vs {allow:,} allowed under {rule})")
    elif not rule_exact:
        matching.setdefault("possible_issues", []).append(
            "salary matching and apron consequences depend on unknown salary amounts")
    return matching, hard_cap, issues


def _scenario_incoming_sides(in_players: str, team: str, con: Any,
                             season: str) -> tuple[list[str], list[str], int, list[dict[str, Any]]]:
    in_names: list[str] = []
    in_unknown: list[str] = []
    in_total = 0
    in_sides: list[dict[str, Any]] = []
    for raw in [x.strip() for x in str(in_players or "").split(",") if x.strip()]:
        hit = _locate_player_team(raw, con, season)
        if hit is None:
            in_unknown.append(raw)
            continue
        cname, cteam, csal = hit
        if canonical_team_abbr(cteam) == canonical_team_abbr(team):
            in_unknown.append(f"{cname} is already on {team.upper()}")
            continue
        in_names.append(cname)
        in_total += int(csal or 0)
        in_sides.append({"player": cname, "from": cteam, "salary": csal})
    return in_names, in_unknown, in_total, in_sides


def _scenario_amount_fields(pay_before: int, pay_after: int,
                            team_salary_before: int, team_salary_after: int,
                            cap_room_before: int, cap_room_after: int,
                            lines: dict[str, Any], partial: bool) -> tuple[dict[str, Any], ...]:
    return (_payroll_amount_fields("payroll_before", int(pay_before), partial),
            _payroll_amount_fields("payroll_after", int(pay_after), partial),
            _payroll_amount_fields("team_salary_before", team_salary_before, partial),
            _payroll_amount_fields("team_salary_after", team_salary_after, partial),
            _room_amount_fields("cap_room", cap_room_after, partial),
            _room_amount_fields("cap_room_before", cap_room_before, partial),
            _room_amount_fields("committed_payroll_cap_room", lines["cap"] - int(pay_after), partial),
            _room_amount_fields("tax_room", lines["tax"] - int(pay_after), partial))


def _scenario_payroll_rows(rows: list[dict[str, Any]], partial: bool) -> list[dict[str, Any]]:
    if not partial:
        return rows
    return [{**row, **_payroll_amount_fields("payroll", int(row.get("payroll") or 0), True)}
            for row in rows]


def _scenario_cap_hold_details(holds_before_detail: list[dict[str, Any]],
                               holds_after_detail: list[dict[str, Any]]) -> list[dict[str, Any]]:
    before_by_name = {normalize_name(row.get("player")): row
                      for row in holds_before_detail}
    return [{**row,
             "included_in_team_salary_before": (before_by_name.get(normalize_name(row.get("player"))) or {}).get("included_in_team_salary", False),
             "included_amount_before": (before_by_name.get(normalize_name(row.get("player"))) or {}).get("included_amount", 0),
             "included_in_team_salary_after": row.get("included_in_team_salary", False),
             "included_amount_after": row.get("included_amount", 0)}
            for row in holds_after_detail]


def _scenario_hard_cap_fields(hard_cap: str, validations: list[dict[str, Any]],
                              matching: dict[str, Any] | None,
                              payroll_rule_state: str) -> dict[str, Any]:
    rows = list(validations)
    if matching:
        rows.append(matching)
    unknown = (payroll_rule_state != "exact"
               or any(row.get("hard_cap_violation_state") == "unknown_partial_payroll"
                      for row in rows))
    violations = [violation for row in rows
                  for violation in row.get("hard_cap_violations") or []]
    violations_lower = [violation for row in rows
                        for violation in row.get("hard_cap_violations_lower_bound") or []]
    return {"hard_cap": None if unknown else hard_cap,
            "hard_cap_violations": None if unknown else violations,
            **({"hard_cap_violations_lower_bound": violations_lower} if unknown else {}),
            "hard_cap_violation_state": "unknown_partial_payroll" if unknown else "exact",
            "hard_cap_nonviolation_provable": False if unknown or violations else True}


def _scenario_legal_state(issues: list[str], validations: list[dict[str, Any]],
                          matching: dict[str, Any] | None,
                          payroll_rule_state: str) -> tuple[bool | None, list[str]]:
    validation_unknown = any(row.get("legal") is None for row in validations)
    matching_unknown = matching is not None and matching.get("legal") is None
    legal = (False if issues else None if (payroll_rule_state != "exact" or validation_unknown or matching_unknown) else True)
    possible = list((matching or {}).get("possible_issues") or [])
    possible.extend(issue for row in validations for issue in row.get("possible_blocking_issues") or [])
    return legal, possible


@tool(description='Cap-scenario arithmetic for one team. "signings" takes '
    'comma-separated amounts or name=amount pairs like "Player=12M, 3000000". '
    'A signing may declare its CBA mechanism and terms in square brackets, '
    'e.g. "Player=40M[bird;years=4]" or "Player=12M[non_bird;prior=BOS;psalary=9M]": '
    'mechanisms are auto, cap_room, bird, early_bird, non_bird, ntmle, tmle, '
    'room_exception, bae, minimum, sign_and_trade; bird-family declarations are '
    'validated against the CBA raise ceilings using the player\'s prior-season '
    'salary from the warehouse when not overridden with psalary=. Undeclared '
    'mechanisms validate as auto and undeclared terms as one-year; the grammar '
    'cannot represent chronological ordering or declared exception state. '
    '"in_players" adds real contracts by name (league-wide lookup). '
    '"trade_out_players" removes roster salary only when those players are '
    'actually traded away. "waive_players" waives roster players; guaranteed '
    'money remains as estimated dead cap. "stretch" uses the CBA '
    'two-times-years-plus-one estimate; player-option years count and '
    'team-option years do not. Optional "waiver_date" (YYYY-MM-DD inside the '
    'scenario league year) selects the timing branch; blank uses the July 1-Aug '
    '31 pre-Sep-1 branch and discloses that default. In the Sep 1-Jun 30 '
    'branch the current-season allocation is unchanged and only future-season '
    'salary is stretched. The retired "out_players" input is '
    'rejected because it hid that distinction. Guarantee data is a '
    'remaining-contract pool, not per-year allocations. Returns the arithmetic '
    'trace, post-move payroll vs cap/tax/first/second apron, the 2023 CBA '
    'restrictions that trigger, and the matching verdict when a trade '
    'portion is present. REACH FOR THIS for any "can X afford/sign Y" or '
    '"what if they waive/trade for Z" ask: "can the Warriors sign Player '
    'for $12M?", "what happens to Phoenix payroll if they waive Beal?", '
    '"does taking back $30M push DEN over the second apron?" It computes '
    'post-move apron status and CBA restrictions directly - do not rebuild '
    'that arithmetic from get_cap_ledger rows. Optional evaluation_date is ISO '
    'YYYY-MM-DD; blank uses the current league date.')
def get_cap_scenario(team: str = "", signings: str = "",
                     in_players: str = "", trade_out_players: str = "",
                     waive_players: str = "", season: str | None = None,
                     stretch: bool = False, waiver_date: str = "",
                     out_players: str = "", evaluation_date: str = "") -> dict[str, Any]:
    team = str(team or "").strip()
    trade_out_players = str(trade_out_players or "").strip()
    waive_players = str(waive_players or "").strip()
    out_players = str(out_players or "").strip()
    if not team:
        return {"tool": "get_cap_scenario", "ok": False, "error": "team needed"}
    if out_players:
        return {"tool": "get_cap_scenario", "ok": False,
                "error": "out_players is retired because it mixed trades and waivers; "
                         "use trade_out_players for salary actually traded away or "
                         "waive_players for a waiver"}
    if not (signings or in_players or trade_out_players or waive_players):
        return {"tool": "get_cap_scenario", "ok": False,
                "error": "no moves given - pass signings, in_players, "
                         "trade_out_players or waive_players"}
    evaluation_day, evaluation_error = _parse_evaluation_date(evaluation_date)
    if evaluation_error or evaluation_day is None:
        return {"tool": "get_cap_scenario", "ok": False,
                "error": evaluation_error or "evaluation_date must be YYYY-MM-DD"}
    if stretch and not waive_players:
        return {"tool": "get_cap_scenario", "ok": False,
                "error": "stretch requires waive_players"}
    from nba_api.stats.static import teams as _teams
    try:
        team_id = coerce_team_id(team)
        team = next(
            item["abbreviation"] for item in _teams.get_teams()
            if item["id"] == team_id)
    except (ValueError, StopIteration):
        return {"tool": "get_cap_scenario", "ok": False,
                "error": team_error_message(team)}
    season = str(season or "").strip()
    sign_rows, bad_signings = _parse_signings(signings)
    if bad_signings:
        return {"tool": "get_cap_scenario", "ok": False,
                "error": "unparseable signing amounts: "
                         + "; ".join(bad_signings)
                         + " (use amounts like 12000000, 12M or $12M)"}
    with _owned_connection(None, read_only=True) as con:
        if not season:
            cols = {r[1] for r in con.execute(
                "PRAGMA table_info(silver_salaries)").fetchall()}
            explicit = sorted(
                c for c in cols
                if _re.fullmatch(r"SALARY_\d{4}_\d{2}", c))
            season = (explicit[-1][len("SALARY_"):].replace("_", "-")
                      if explicit else
                      (_pkg()._salary_vintage(con)[0]
                       or _pkg().current_season()
                       or _pkg().resolve_season(None)))
        if season:
            guard_error = _trade_guard_vintage_error(con, season)
            if guard_error:
                return {"tool": "get_cap_scenario", "ok": False,
                        "error": guard_error}
        waiver_timing, waiver_timing_error = resolve_waiver_timing(waiver_date, season)
        if waiver_timing_error:
            return {"tool": "get_cap_scenario", "ok": False,
                    "error": waiver_timing_error}
        try:
            pay_before, roster, dead_rows = _payroll(team, con, season)
        except SalaryColumnError as exc:
            return {"tool": "get_cap_scenario", "ok": False,
                    "reason": exc.reason, "error": str(exc)}
        hold_payload = _cap_hold_payload(con, team, season)
        hold_rows = list(hold_payload.get("rows") or [])
        option_signing_error = _pending_option_signing_error(hold_rows, sign_rows)
        if option_signing_error:
            return {"tool": "get_cap_scenario", "ok": False,
                    "error": option_signing_error}
        lines_res = cap_lines_for_season(con, season)
        if not lines_res["ok"]:
            return {"tool": "get_cap_scenario", "ok": False,
                    "reason": "cap_lines_unavailable",
                    "error": lines_res["error"]}
        lines = lines_res["lines"]
        lines_projected = bool(lines_res["projected"])
        exception_amounts = exception_amounts_for_season(con, season)
        trade_total, trade_names, trade_unknown = _match_trade_players(
            team, trade_out_players, con, season)
        _waive_total, waive_names, waive_unknown = _match_trade_players(
            team, waive_players, con, season)
        overlap = sorted(set(trade_names) & set(waive_names))
        if overlap:
            return {"tool": "get_cap_scenario", "ok": False,
                    "error": "players cannot be both traded out and waived: "
                             + ", ".join(overlap)}
        in_names, in_unknown, in_total, in_sides = _scenario_incoming_sides(
            in_players, team, con, season)
        outgoing_unknown = trade_unknown + waive_unknown
        if outgoing_unknown or in_unknown:
            return {"tool": "get_cap_scenario", "ok": False,
                    "error": _trade_unknown_message(
                        team, outgoing_unknown, team, in_unknown, con)}
        waiver_tails = {name: player_contract_tail(con, name, team, season)
                        for name in waive_names}
        moves: list[dict[str, Any]] = []
        for name in trade_names:
            row = next((p for p in roster if p["player"] == name), None)
            amount = int((row or {}).get("salary") or 0)
            moves.append({"kind": "trade_out", "detail": f"out {name}",
                          "amount": amount})
        for name in waive_names:
            row = next((p for p in roster if p["player"] == name), None)
            amount = int((row or {}).get("salary") or 0)
            moves.append(waiver_move(con, team, name, amount, season, stretch,
                                     waiver_tails.get(name), waiver_timing))
        for sign_row in sign_rows:
            name, amount = sign_row["name"], sign_row["amount"]
            move: dict[str, Any] = {"kind": "signing", "detail": f"sign {name}",
                                    "amount": amount, "player": name}
            for key in ("mechanism", "years", "prior_team", "prior_salary"):
                if sign_row.get(key) is not None:
                    move[key] = sign_row[key]
            if move.get("mechanism") in ("bird", "early_bird", "non_bird"):
                move.setdefault("prior_team", team)
                move.setdefault("free_agent_status", {
                    "bird": "qualifying_veteran",
                    "early_bird": "early_qualifying_veteran",
                    "non_bird": "non_qualifying_veteran"}[move["mechanism"]])
                prior = move.get("prior_salary")
                if prior is None:
                    prior = _prior_season_salary(con, name, season)
                    if prior is not None:
                        move["prior_salary"] = prior
                        move["prior_salary_basis"] = "warehouse_prior_season_salary"
            moves.append(move)
        for side in in_sides:
            moves.append({"kind": "trade_in",
                          "detail": f"in {side['player']} (from {side['from']})",
                          "amount": int(side["salary"] or 0)})
        salary_date = _salary_date(con)
        source = _payroll_source(con)
        charge_inputs = _cap_room_charge_inputs(con, team, season)
    hold_names = {normalize_name(row.get("player") or row.get("PLAYER_NAME"))
                  for row in hold_rows if row.get("player") or row.get("PLAYER_NAME")}
    signed_holds = {normalize_name(row["name"]) for row in sign_rows
                    if normalize_name(row["name"]) in hold_names}
    holds_before_detail, cap_holds_before, hold_count_before = _hold_inclusion(
        hold_rows, set(), set())
    holds_after_detail, cap_holds_after, hold_count_after = _hold_inclusion(
        hold_rows, set(), signed_holds)
    players_charge_before = _charge_players(charge_inputs, len(roster))
    if charge_inputs.get("available"):
        roster_charges_before = _roster_charge(
            players_charge_before, hold_count_before, int(charge_inputs["minimum"]))
    else:
        roster_charges_before = 0
    payroll_status = _payroll_amount_status(roster, dead_rows)
    payroll_partial = bool(payroll_status["amount_unknown"])
    team_salary_before = int(pay_before) + cap_holds_before + roster_charges_before
    cap_room_before = lines["cap"] - team_salary_before
    signing_validation = _validate_legacy_signings(
        team.upper(), moves, pay_before, lines=lines, season=season,
        team_salary_before=team_salary_before, hold_rows=hold_rows,
        exception_amounts=exception_amounts, payroll_partial=payroll_partial)
    room_before = max(0, cap_room_before)
    trace = scenario_trace(pay_before, moves,
                           f"{team.upper()} committed payroll")
    rows = trace["steps"]
    step = trace["next_step"]
    pay_after = trace["pay_after"]
    roster_delta = (len(in_names) + len(sign_rows)
                    - len(trade_names) - len(waive_names))
    players_charge_after = players_charge_before + roster_delta
    if charge_inputs.get("available"):
        roster_charges_after = _roster_charge(
            players_charge_after, hold_count_after, int(charge_inputs["minimum"]))
    else:
        roster_charges_after = 0
    team_salary_after = int(pay_after) + cap_holds_after + roster_charges_after
    cap_room_after = lines["cap"] - team_salary_after
    state_after = _bounded_apron_state(int(pay_after), lines, payroll_partial)
    payroll_rule_state = _payroll_rule_state(int(pay_after), lines, payroll_partial)
    issues: list[str] = []
    matching: dict[str, Any] | None = None
    hard_cap = ""
    if trade_names and in_names:
        matching, hard_cap, matching_issues = _trade_matching_result(
            team, trade_names, in_names, trade_total, in_total, pay_after,
            state_after, room_before, season, evaluation_day, lines,
            payroll_partial=payroll_partial)
        issues.extend(matching_issues)
    hard_cap = _merge_cap_labels(hard_cap, signing_validation["hard_cap"])
    issues.extend(signing_validation["blocking"])
    roster_before = len(roster)
    roster_after = roster_before + roster_delta
    issues.extend(_roster_issues(roster_after))
    rows.append({"step": step, "kind": "post_move",
                 "detail": "post-move payroll", "delta": 0,
                 "payroll": pay_after})
    rows = _scenario_payroll_rows(rows, payroll_partial)
    cap_hold_details = _scenario_cap_hold_details(holds_before_detail, holds_after_detail)
    (payroll_before_fields, payroll_after_fields, team_salary_before_fields,
     team_salary_after_fields, cap_room_fields, cap_room_before_fields,
     committed_room_fields, tax_room_fields) = _scenario_amount_fields(
        int(pay_before), int(pay_after), team_salary_before, team_salary_after,
        cap_room_before, cap_room_after, lines, payroll_partial)
    scenario_legal, possible_issues = _scenario_legal_state(
        issues, signing_validation["validations"], matching, payroll_rule_state)
    hardcap_summary = _scenario_hard_cap_fields(
        hard_cap, signing_validation["validations"], matching, payroll_rule_state)
    summary: dict[str, Any] = {
            "team": team.upper(), "season": season,
            **payroll_before_fields,
            **payroll_after_fields,
            "delta": pay_after - pay_before,
            **team_salary_before_fields,
            **team_salary_after_fields,
            "team_salary_unit": "usd_dollars",
            "cap_holds_before": cap_holds_before,
            "cap_holds_after": cap_holds_after,
            "cap_hold_money_unit": "usd_dollars",
            "roster_charges_before": roster_charges_before,
            "roster_charges_after": roster_charges_after,
            **cap_room_fields,
            **cap_room_before_fields,
            "cap_room_unit": "usd_dollars",
            **committed_room_fields,
            **tax_room_fields,
            "room_apron1": state_after["room_apron1"],
            "room_apron2": state_after["room_apron2"],
            **{key: state_after[key] for key in
               ("room_apron1_upper_bound", "room_apron2_upper_bound")
               if key in state_after},
            "over_tax": state_after["over_tax"],
            "over_apron1": state_after["over_apron1"],
            "over_apron2": state_after["over_apron2"],
            **hardcap_summary,
            **payroll_status,
            "payroll_rule_state": payroll_rule_state,
            "roster_before": roster_before, "roster_after": roster_after,
        }
    res = {
        "tool": "get_cap_scenario", "ok": True,
        "legal": scenario_legal,
        "salary_basis": _payroll_proxy_meta()["salary_basis"],
        "ats_exact": False,
        "rows": rows,
        "summary": summary,
        "restrictions": _scenario_restrictions(
            {**state_after, "cap_room": None if payroll_partial else cap_room_after}, season),
        "cap_hold_details": cap_hold_details,
        "issues": issues,
        **({"possible_issues": possible_issues} if possible_issues else {}),
        "signing_validations": signing_validation["validations"],
        "signing_exception_state": signing_validation["state"],
        "blocking_issues": signing_validation["blocking"],
        "advisory_issues": signing_validation["advisory"],
        "meta": {"source": source, "rules": "v2-2023cba",
                 "salary_date": salary_date, "season": season,
                 "evaluation_date": evaluation_day.isoformat(),
                 "transition_tpe_active": _transition_tpe_active(season, evaluation_day),
                 "signing_validation_version": SIGNING_VALIDATION_VERSION,
                 "signing_proxy_disclosure": SIGNING_PROXY_DISCLOSURE,
                 "cap_lines": lines,
                 "cap_lines_projected": lines_projected,
                 "cap_lines_source": lines_res["source"],
                 "cap_lines_exact": lines_res["exact"],
                 "cap_lines_approximation_basis": lines_res["approximation_basis"],
                 "cap_hold_derivation": hold_payload.get("meta") or {},
                 "team_salary_note": "summary cap_room uses team salary including active cap holds and dynamic incomplete-roster charges; payroll_after remains the committed payroll proxy used for tax/apron comparisons",
                 **_payroll_proxy_meta(),
                 "roster_note": "player counts come from the salary sheet and "
                                "may include dead money; confirm against the "
                                "roster table",
                 **{k: v for k, v in lines.items()}},
    }
    if waive_names:
        res["meta"]["waiver_basis"] = WAIVER_BASIS
        res["meta"]["waiver_timing"] = waiver_timing
    if matching is not None:
        res["matching"] = matching
    return declare_money(res, ["amount", "payroll", "payroll_before", "payroll_after", "payroll_before_known", "payroll_before_upper_bound", "payroll_after_known", "payroll_after_upper_bound", "delta", "team_salary_before", "team_salary_after", "team_salary_before_known", "team_salary_before_upper_bound", "team_salary_after_known", "team_salary_after_upper_bound", "cap_holds_before", "cap_holds_after", "roster_charges_before", "roster_charges_after", "cap_room", "cap_room_upper_bound", "cap_room_before", "cap_room_before_upper_bound", "committed_payroll_cap_room", "committed_payroll_cap_room_upper_bound", "tax_room", "tax_room_upper_bound", "room_apron1", "room_apron2", "room_apron1_upper_bound", "room_apron2_upper_bound", "post_move_payroll", "post_move_payroll_known", "post_move_payroll_upper_bound", "post_move_apron_room", "post_move_apron_room_upper_bound", "incoming", "outgoing", "allowed_incoming", "included_amount_before", "included_amount_after"])
