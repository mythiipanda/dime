from typing import Any

from ..cap_rules import apron_state, roster_issues
from ..signing_rules import EXCEPTION_RULES, scaled_exception_rules
from .cap_hold_derivation import hold_amount
from .cap_sheet import cap_lines_for_season, exception_amounts_for_season

_EXCEPTION_HARD_CAP_LINE = {"first apron": "apron1", "second apron": "apron2"}


def _fmt_money(value: float | int) -> str:
    v = float(value)
    sign = "-" if v < 0 else ""
    return f"{sign}${abs(v) / 1_000_000:.1f}M"


def _exceptions_block(con, lines: dict[str, Any], effects: list[dict[str, Any]],
                      pay_after: int, season: str) -> list[dict[str, Any]]:
    warehouse_amounts = exception_amounts_for_season(con, season)
    if warehouse_amounts:
        rules = scaled_exception_rules(lines, season, warehouse_amounts,
                                       f"warehouse silver_cap_room {season} exception estimates")
    else:
        rules = scaled_exception_rules(lines, season)
    rows = []
    for name, rule in rules.items():
        amount = int(rule["amount"])
        signings = [e for e in effects
                    if e["kind"] == "signing" and e.get("exception") == name]
        used = sum(int(e["delta"]) for e in signings)
        over = next((int(e["delta"]) for e in signings if int(e["delta"]) > amount), 0)
        apron_line = _EXCEPTION_HARD_CAP_LINE.get(str(rule.get("apron") or ""))
        rows.append({
            "exception": name,
            "amount": amount,
            "amount_basis": str(rule.get("amount_basis") or ""),
            "used": used,
            "remaining": max(0, amount - used),
            "hard_caps": bool(signings) and bool(apron_line),
            "exceeds": over or None,
            "unavailable": bool(apron_line) and pay_after > lines[apron_line],
        })
    return rows


def _tpe_disclosures(rows: list, season: str, team: str,
                     default_origin: int | None = None) -> list[dict[str, Any]]:
    try:
        start = int(str(season)[:4])
    except (TypeError, ValueError):
        return []
    out = []
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        if str(raw.get("team") or "").strip().upper() != team:
            continue
        amount = raw.get("amount")
        if not isinstance(amount, int) or amount <= 0:
            continue
        origin = raw.get("origin_year")
        origin = int(origin) if isinstance(origin, int) else (default_origin or start)
        if origin + 1 < start:
            status = "expired"
        elif origin > start:
            status = "not yet available"
        else:
            status = "active"
        out.append({
            "amount": amount,
            "kind": str(raw.get("kind") or "ordinary"),
            "exactness": str(raw.get("exactness") or "user_declared"),
            "status": status,
            "note": ("exception disclosure only, no payroll effect; season-grain expiry is "
                     "approximate, exact dates are not carried"),
        })
    return out


def adjusted_rows(season: str, base_rows: list[dict[str, Any]],
                  removals: list[tuple[str, str, int]],
                  row_additions: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    removed = {name for name, from_season, _contract_id in removals if season >= from_season}
    terminated_ids = {contract_id for _name, from_season, contract_id in removals
                      if season >= from_season}
    rows = []
    for row in base_rows:
        key = str(row.get("player") or "").lower()
        if key not in removed:
            rows.append(row)
    for added in row_additions.get(season, []):
        if added.get("contract_id") in terminated_ids:
            continue
        rows.append({key: value for key, value in added.items() if key != "contract_id"})
    rows.sort(key=lambda r: -int(r.get("salary") or 0))
    return rows


def _serialized_effects(effects: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"move": e["move"], "kind": e["kind"], "detail": e["detail"],
             "delta": int(e["delta"]), "exactness": e.get("exactness", "exact"),
             **({"exception": e["exception"]} if e.get("exception") else {}),
             **({"disclosure": e["disclosure"]} if e.get("disclosure") else {})}
            for e in sorted(effects, key=lambda e: e["move"])]


def _hold_details(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"player": str(r.get("PLAYER_NAME") or r.get("player") or ""),
             "amount": hold_amount(r) or None,
             "fa_type": str(r.get("FA_TYPE") or ""),
             **({"re_free_agency": True} if r.get("re_free_agency") else {}),
             **({"assumption": r.get("re_free_agency_assumption")}
                if r.get("re_free_agency_assumption") else {})}
            for r in rows]


def _boundary_effect(effect: dict[str, Any], season: str | None) -> bool:
    if season is None:
        return False
    origin = effect.get("_origin_season")
    return isinstance(origin, str) and origin < season


def _ordering_notes(effects: list[dict[str, Any]], pay_before: int, cap: int,
                    season: str | None = None) -> list[str]:
    notes = []
    boundary_delta = sum(int(e["delta"]) for e in effects if _boundary_effect(e, season))
    ordered_effects = [e for e in effects if not _boundary_effect(e, season)]
    signings = [e for e in ordered_effects if e["kind"] == "signing"
                and e.get("exception", "cap_room") == "cap_room"]
    for effect in signings:
        prior_deltas = sum(int(e["delta"]) for e in ordered_effects if e["move"] < effect["move"])
        simultaneous_hold_delta = sum(int(e["delta"]) for e in ordered_effects
                                      if e["move"] == effect["move"]
                                      and e["kind"] == "cap_hold_extinguished")
        running_pay = pay_before + boundary_delta + prior_deltas + simultaneous_hold_delta
        room_at_signing = cap - running_pay
        if effect["delta"] > room_at_signing:
            notes.append(
                f"move {effect['move']}: signing {_fmt_money(effect['delta'])} exceeds the "
                f"{_fmt_money(room_at_signing)} of cap room available at that point. "
                "This is order-dependent: renouncing or waiving earlier in the sequence changes this")
    return notes


def _hard_cap_fields(effects: list[dict[str, Any]], pay_after: int,
                     lines: dict[str, Any], team: str) -> dict[str, Any]:
    hard_cap_by_apron: dict[str, set[str]] = {}
    for effect in effects:
        rule = EXCEPTION_RULES.get(str(effect.get("exception") or ""))
        if rule and rule.get("apron"):
            hard_cap_by_apron.setdefault(str(rule["apron"]), set()).add(str(effect["exception"]))
    triggers = sorted({name for names in hard_cap_by_apron.values() for name in names})
    violations = []
    for apron, names in sorted(hard_cap_by_apron.items()):
        line_key = _EXCEPTION_HARD_CAP_LINE[apron]
        if pay_after > lines[line_key]:
            violations.append(f"{team} is hard-capped at the {apron} after using "
                              f"the {'/'.join(t.upper() for t in sorted(names))}. "
                              f"Payroll {_fmt_money(pay_after)} exceeds {_fmt_money(lines[line_key])}")
    return {"hard_cap_triggers": triggers,
            "hard_cap_violation": " ".join(violations),
            "exception_usage": sorted({e["exception"] for e in effects
                                       if e.get("exception") and e["exception"] != "cap_room"})}


def _hold_output_fields(start_holds: dict[str, Any], end_holds: dict[str, Any],
                        hold_source: dict[str, Any],
                        lifecycle_events: list[dict[str, Any]]) -> dict[str, Any]:
    fields = {"cap_holds": int(start_holds["total"]),
              "cap_holds_after": int(end_holds["total"])}
    if not start_holds["rows"] and not end_holds["rows"] and not lifecycle_events:
        return fields
    fields.update({
        "cap_holds_exactness": hold_source.get("exactness", "unvalidated"),
        "cap_hold_details": _hold_details(start_holds["rows"]),
        "cap_hold_details_after": _hold_details(end_holds["rows"]),
        "cap_hold_lifecycle_events": lifecycle_events,
        "cap_hold_disclosure": ("unsigned cap holds persist across league-year boundaries until signed "
                                "or renounced; re-free-agency amounts after scenario contracts use "
                                "the disclosed salary proxy, not a fresh rights-aware derivation")})
    return fields


def _component_coverage(base: dict[str, Any], effects: list[dict[str, Any]],
                        hold_source: dict[str, Any]) -> dict[str, dict[str, Any]]:
    coverage: dict[str, dict[str, Any]] = {}
    for name in ("committed", "roster_payroll", "pending_option", "incomplete_roster_charges"):
        coverage[name] = {"status": "complete", "true_zero": False, "detail": None}
    dead_rows = list(base.get("dead_money_detail") or [])
    proxy_dead = any(str(effect.get("kind") or "").startswith("waive")
                     and str(effect.get("exactness") or "") in ("proxy", "unresolved")
                     for effect in effects)
    unknown_dead = [row for row in dead_rows
                    if row.get("amount_unknown") or row.get("salary") is None]
    if proxy_dead or unknown_dead:
        reasons = []
        if proxy_dead:
            reasons.append("waive effects resolved with proxy or unresolved exactness")
        if unknown_dead:
            reasons.append(f"{len(unknown_dead)} dead-money row(s) with unknown amounts")
        coverage["dead_money"] = {"status": "incomplete", "true_zero": False,
                                  "detail": "; ".join(reasons)}
    elif not dead_rows or all(int(row.get("salary") or 0) == 0 for row in dead_rows):
        coverage["dead_money"] = {"status": "complete", "true_zero": True,
                                  "detail": "no dead-money obligations carried"}
    else:
        coverage["dead_money"] = {"status": "complete", "true_zero": False, "detail": None}
    unknown_holds = int(hold_source.get("unknown_count") or 0)
    hold_error = str((hold_source.get("meta") or {}).get("derivation_status") or "") == "error"
    hold_total = int(hold_source.get("total") or 0)
    if hold_error:
        coverage["cap_holds"] = {"status": "incomplete", "true_zero": False,
                                 "detail": "cap-hold derivation errored"}
    elif unknown_holds:
        coverage["cap_holds"] = {"status": "incomplete", "true_zero": False,
                                 "detail": f"{unknown_holds} hold(s) with unknown amounts"}
    elif hold_total == 0:
        coverage["cap_holds"] = {"status": "complete", "true_zero": True,
                                 "detail": "no active cap holds"}
    else:
        coverage["cap_holds"] = {"status": "complete", "true_zero": False, "detail": None}
    return coverage


def _component_availability(base: dict[str, Any], effects: list[dict[str, Any]],
                            hold_source: dict[str, Any]) -> dict[str, bool]:
    component = dict(base.get("component_availability") or {
        "committed": True, "roster_payroll": True, "pending_option": True,
        "dead_money": True, "cap_holds": True, "incomplete_roster_charges": False})
    proxy_dead = any(str(effect.get("kind") or "").startswith("waive")
                     and str(effect.get("exactness") or "") in ("proxy", "unresolved")
                     for effect in effects)
    zero_or_unknown_dead = any(
        row.get("amount_unknown") or row.get("salary") is None or int(row.get("salary") or 0) == 0
        for row in (base.get("dead_money_detail") or []))
    if proxy_dead or zero_or_unknown_dead:
        component["dead_money"] = False
    unknown_holds = int(hold_source.get("unknown_count") or 0) > 0
    hold_error = str((hold_source.get("meta") or {}).get("derivation_status") or "") == "error"
    component["cap_holds"] = not unknown_holds and not hold_error
    return component



def _coverage_status(lines_res: dict[str, Any]) -> tuple[str, str | None]:
    if not bool(lines_res["exact"]):
        return "beyond_coverage", (
            "cap, tax and apron lines for this season are not carried in the "
            "warehouse; league line projections end earlier, so no line math "
            "is shown here rather than a projection of a projection. Contract "
            "commitments below are exact salary-table data")
    if bool(lines_res["projected"]):
        return "lines_projected", None
    return "lines_official", None


def render_projection_blocks(con, team: str, base_season: str, seasons: list[str],
                             baseline: dict[str, dict[str, Any]],
                             processor, holds,
                             holds_by_season: dict[str, dict[str, Any]],
                             moves_by_season: dict[str, list[tuple[int, dict[str, Any]]]],
                             tpes_in: list[dict[str, Any]]) -> tuple[list[dict[str, Any]] | None, str | None]:
    season_blocks: list[dict[str, Any]] = []
    for season in seasons:
        lines_res = cap_lines_for_season(con, season)
        if not lines_res["ok"]:
            return None, str(lines_res["error"])
        lines = lines_res["lines"]
        base = baseline.get(season, {"payroll": 0, "players": [], "roster_count": 0})
        start_holds = holds.start_snapshot(season)
        end_holds = holds.end_snapshot(season)
        pay_before = int(base["payroll"]) + int(start_holds["total"])
        effects = processor.carried.get(season, [])
        pay_after = pay_before + sum(int(e["delta"]) for e in effects)
        player_rows = adjusted_rows(season, base["players"], processor.removals,
                                    processor.row_additions)
        roster_after = len(player_rows)
        state = apron_state(pay_after, lines)
        hard_cap = _hard_cap_fields(effects, pay_after, lines, team)
        hard_cap_triggers = hard_cap["hard_cap_triggers"]
        hold_source = holds_by_season.get(season) or {}
        lifecycle_events = [dict(event) for event in holds.re_free_agency_events
                            if event.get("season") == season]
        component_availability = _component_availability(base, effects, hold_source)
        component_coverage = _component_coverage(base, effects, hold_source)
        coverage_status, coverage_disclosure = _coverage_status(lines_res)
        beyond = coverage_status == "beyond_coverage"
        season_blocks.append({
            "season": season,
            "coverage_status": coverage_status,
            **({"coverage_disclosure": coverage_disclosure}
               if coverage_disclosure else {}),
            "pay_before": pay_before,
            "pay_after": pay_after,
            "roster_payroll": int(base.get("roster_payroll") or 0),
            "dead_money": int(base.get("dead_money") or 0),
            "dead_money_detail": list(base.get("dead_money_detail") or []),
            "component_availability": component_availability,
            "component_coverage": component_coverage,
            **({"dead_money_players": [{"player": p["player"], "salary": p["salary"]}
                                       for p in base.get("dead_money_detail", [])]}
               if base.get("dead_money_detail") else {}),
            "cap_room": None if beyond else lines["cap"] - pay_after,
            "state": None if beyond else state,
            "lines": None if beyond else lines,
            "lines_projected": bool(lines_res["projected"]),
            "cap_lines_source": lines_res["source"],
            "cap_lines_exact": bool(lines_res["exact"]),
            "cap_lines_approximation_basis": lines_res["approximation_basis"],
            "players": player_rows,
            "roster_before": int(base["roster_count"]),
            "roster_after": roster_after,
            "roster_count_exact": roster_after,
            "roster_issues": roster_issues(roster_after),
            "hard_cap": "" if beyond else (hard_cap_triggers[0] + " apron" if hard_cap_triggers else ""),
            "hard_cap_violation": None if beyond else hard_cap["hard_cap_violation"],
            "exception_usage": None if beyond else hard_cap["exception_usage"],
            "effects": _serialized_effects(effects),
            "moves_in_season": len(moves_by_season.get(season, [])),
            "ordering_notes": [] if beyond else _ordering_notes(
                effects, pay_before, lines["cap"], season),
            "exceptions": [] if beyond else _exceptions_block(con, lines, effects, pay_after, season),
            **({"trade_exceptions": disclosed}
               if (disclosed := _tpe_disclosures(
                       tpes_in, season, team,
                       default_origin=int(str(base_season)[:4]))) else {}),
            **_hold_output_fields(start_holds, end_holds, hold_source, lifecycle_events),
        })
    return season_blocks, None
