import re as _re
from datetime import date, datetime
from fractions import Fraction
from typing import Any
from zoneinfo import ZoneInfo

from ..sources.cba_article_vii import cba_cap_lines
from .hard_cap_fsm import evaluate_hard_cap_transition

CAP = cba_cap_lines("2026-27")
CAP_GROWTH_ASSUMPTION = 0.07
EXPANDED_TPE_CUSHION = 9_096_000
EXPANDED_TPE_LOW_MAX = EXPANDED_TPE_CUSHION - 250_000
EXPANDED_TPE_MID_MAX = 4 * EXPANDED_TPE_LOW_MAX
EXPANDED_TPE_CUSHION_BY_SEASON = {
    "2023-24": 7_500_000,
    "2024-25": 7_752_000,
    "2025-26": 8_527_000,
    "2026-27": 9_096_000,
}
FROZEN_PICK_OFFSET = 7
TPE_CUSHION = 250_000
PAYROLL_PROXY_DISCLOSURE = (
    "Approximation, not exact Apron Team Salary: this result uses the "
    "warehouse salary ledger of listed player salaries only. It does not "
    "calculate exact ATS because performance bonuses (including unlikely "
    "bonuses counted for apron purposes), waived/stretched dead money, "
    "retired-player or grievance amounts, minimum-contract apron adjustments, "
    "restricted free-agent/offer-sheet/required-tender amounts, exception "
    "bookkeeping, two-way/conversion status, and offseason next-year "
    "assumptions are missing or estimated. Apron room, hard-cap, and TPE "
    "conclusions are screening estimates and can be wrong near either apron; "
    "do not represent this as a final CBA legality determination.")
ATS_MISSING_INPUTS = [
    "performance_bonus_amounts_and_likelihood",
    "contract_component_and_protection_allocations",
    "actual_dead_money_and_stretch_elections",
    "rfa_offer_sheet_required_tender_and_free_agent_state",
    "exception_inventory_and_usage",
    "contract_subtype_timing_flags",
    "official_team_salary_reconciliation",
]
_TRIGGER_LABELS = {
    "aggregation": "the Aggregated Standard Traded Player Exception",
    "sending cash": "cash in a trade",
    "a sign-and-trade generated exception": "a sign-and-trade-generated Traded Player Exception",
    "the sign-and-trade": "a sign-and-trade acquisition",
    "the prior-year traded player exception": "the prior-year traded player exception",
    "expanded salary matching": "the Expanded Traded Player Exception",
    "the non-taxpayer mid-level exception": "the non-taxpayer mid-level exception",
    "the bi-annual exception": "the bi-annual exception",
    "the taxpayer mid-level exception": "the taxpayer mid-level exception",
    "the high-salary waived-player signing": "the high-salary waived-player signing",
}
_NO_AVAILABLE_MATCH_RULE = ("no available salary-matching structure "
                            "(no outgoing player salary)")


def league_today() -> date:
    return datetime.now(ZoneInfo("America/New_York")).date()


def parse_league_evaluation_date(value: Any) -> tuple[date | None, str | None]:
    if value in (None, ""):
        return league_today(), None
    if not isinstance(value, str) or not _re.fullmatch(
            r"\d{4}-\d{2}-\d{2}", value):
        return None, "evaluation_date must be YYYY-MM-DD"
    try:
        return date.fromisoformat(value), None
    except ValueError:
        return None, "evaluation_date must be YYYY-MM-DD"


def materialize_league_evaluation_date(value: Any) -> dict[str, Any]:
    evaluation_day, evaluation_error = parse_league_evaluation_date(value)
    materialized = (evaluation_day.isoformat()
                    if evaluation_day is not None else None)
    inputs = ["warehouse_sha256", "implementation_revision"]
    if value in (None, ""):
        inputs.append("league_date")
    return {
        "materialized_args": {"evaluation_date": materialized},
        "implicit": value in (None, ""),
        "cacheable": evaluation_error is None,
        "validation_error": evaluation_error,
        "timezone": "America/New_York",
        "invalidation_inputs": inputs,
    }


def transition_tpe_active(season: str, evaluation_day: date | None) -> bool:
    return (str(season or "") == "2023-24" and evaluation_day is not None
            and date(2023, 7, 1) <= evaluation_day <= date(2024, 4, 14))


def transition_matching_state(season: str, evaluation_day: date | None,
                              incoming: int, outgoing: int,
                              over_apron1: bool) -> dict[str, Any]:
    active = transition_tpe_active(season, evaluation_day)
    applicable = (active and over_apron1 and outgoing > 0
                  and incoming <= outgoing * 11 // 10)
    return {"active": active,
            "apron_match_percent": 110 if active else 100,
            "applicable": applicable}


def payroll_proxy_meta() -> dict[str, Any]:
    return {
        "salary_basis": "approximate_salary_ledger_not_exact_apron_team_salary",
        "ats_exact": False,
        "ats_missing_inputs": list(ATS_MISSING_INPUTS),
        "payroll_proxy_disclosure": PAYROLL_PROXY_DISCLOSURE,
    }


def apron_state(payroll: int, lines: dict[str, Any]) -> dict[str, object]:
    return {
        "over_tax": payroll > lines["tax"],
        "over_apron1": payroll > lines["apron1"],
        "over_apron2": payroll > lines["apron2"],
        "room_apron1": lines["apron1"] - payroll,
        "room_apron2": lines["apron2"] - payroll,
    }


def _season_start(season: str) -> int | None:
    match = _re.fullmatch(r"(\d{4})-(\d{2})", str(season or ""))
    if not match:
        return None
    start = int(match.group(1))
    return start if int(match.group(2)) == (start + 1) % 100 else None


def _nearest_thousand(value: Fraction) -> int:
    return int((value + 500) / 1000) * 1000


def expanded_tpe_cushion(season: str = "2026-27",
                         lines: dict[str, Any] | None = None) -> int:
    season = str(season or "").strip()
    exact = EXPANDED_TPE_CUSHION_BY_SEASON.get(season)
    if exact is not None:
        return exact
    start = _season_start(season)
    cap_amount = (lines or {}).get("cap")
    if start is None or start <= 2023 or not isinstance(cap_amount, int) or cap_amount <= 0:
        raise ValueError(
            f"expanded TPE constants unavailable for {season or 'unknown season'}; "
            "exact season or season cap line required")
    scaled = (Fraction(7_500_000, 1) * Fraction(cap_amount, 1)
              / Fraction(cba_cap_lines("2023-24")["cap"], 1))
    return _nearest_thousand(scaled)


def expanded_tpe_band(season: str = "2026-27",
                      lines: dict[str, Any] | None = None) -> dict[str, int]:
    cushion = expanded_tpe_cushion(season, lines)
    low_max = cushion - TPE_CUSHION
    return {"cushion": cushion, "low_max": low_max, "mid_max": 4 * low_max}


def _million_label(amount: int) -> str:
    value = amount / 1_000_000
    return f"{value:.3f}".rstrip("0").rstrip(".")


def allowed_incoming(outgoing: int, over_apron1: bool,
                     cap_room: int = 0, *, season: str = "2026-27",
                     lines: dict[str, Any] | None = None,
                     apron_match_percent: int = 100) -> tuple[int, str]:
    if outgoing <= 0 and cap_room <= 0:
        return 0, _NO_AVAILABLE_MATCH_RULE
    if over_apron1:
        matched = outgoing * apron_match_percent // 100
        transition = ", 2023-24 transitional" if apron_match_percent == 110 else ""
        return matched, f"{apron_match_percent}% (above the first apron{transition})"
    band = expanded_tpe_band(season, lines)
    low = outgoing * 2 + 250_000
    middle = outgoing + band["cushion"]
    high = outgoing * 5 // 4 + 250_000
    matched = int(max(min(low, middle), high))
    if outgoing <= band["low_max"]:
        rule = "200% plus $250k (below the first apron)"
    elif outgoing <= band["mid_max"]:
        rule = (f"outgoing salary plus ${_million_label(band['cushion'])}M "
                "(below the first apron)")
    else:
        rule = "125% plus $250k (below the first apron)"
    if cap_room > 0 and outgoing + cap_room + 250_000 > matched:
        return outgoing + cap_room + 250_000, "cap room plus outgoing salary plus $250k (under the cap)"
    return matched, rule


def outgoing_needed(incoming: int, over_apron1: bool,
                    cap_room: int = 0, *, season: str = "2026-27",
                    lines: dict[str, Any] | None = None,
                    apron_match_percent: int = 100) -> int:
    if incoming <= 0:
        return 0
    if over_apron1:
        return -(-incoming * 100 // apron_match_percent)
    if cap_room > 0 and incoming <= cap_room + 250_000:
        return 0
    band = expanded_tpe_band(season, lines)
    candidates: list[int] = []
    tier1 = max(1, -(-(incoming - 250_000) // 2))
    if tier1 <= band["low_max"]:
        candidates.append(tier1)
    tier2 = incoming - band["cushion"]
    if band["low_max"] < tier2 <= band["mid_max"]:
        candidates.append(tier2)
    tier3 = -(-(incoming - 250_000) * 4 // 5)
    if tier3 > band["mid_max"]:
        candidates.append(tier3)
    needed = min(candidates) if candidates else 0
    if cap_room > 0:
        room_needed = max(1, incoming - cap_room - 250_000)
        needed = min(needed, room_needed) if needed else room_needed
    return needed


def witness_incoming_fits(incoming: int, outgoing: int, over_apron1: bool,
                          cap_room: int = 0, *, season: str = "2026-27",
                          lines: dict[str, Any] | None = None,
                          apron_match_percent: int = 100) -> bool:
    incoming = int(incoming or 0)
    outgoing = int(outgoing or 0)
    if incoming <= 0:
        return True
    if over_apron1:
        return incoming * 100 <= outgoing * int(apron_match_percent)
    if outgoing < 0:
        return False
    if cap_room > 0 and incoming <= outgoing + int(cap_room) + TPE_CUSHION:
        return True
    if outgoing <= 0:
        return False
    band = expanded_tpe_band(season, lines)
    if outgoing <= band["low_max"]:
        return incoming <= outgoing * 2 + TPE_CUSHION
    if outgoing <= band["mid_max"]:
        return incoming <= outgoing + band["cushion"]
    return incoming * 4 <= outgoing * 5 + TPE_CUSHION * 4


def validate_allowed_incoming_witness(
        outgoing: int, over_apron1: bool, claimed_allowed: int,
        cap_room: int = 0, *, season: str = "2026-27",
        lines: dict[str, Any] | None = None,
        apron_match_percent: int = 100) -> list[str]:
    violations: list[str] = []
    kwargs: dict[str, Any] = {"season": season, "lines": lines,
              "apron_match_percent": apron_match_percent}
    claimed = int(claimed_allowed)
    if claimed < 0:
        violations.append(f"claimed allowed incoming {claimed} is negative")
        return violations
    if int(outgoing or 0) <= 0 and int(cap_room or 0) <= 0:
        if claimed != 0:
            violations.append(
                f"claimed allowed incoming {claimed} but no matching "
                "structure exists with zero outgoing and zero cap room")
        return violations
    if claimed and not witness_incoming_fits(
            claimed, outgoing, over_apron1, cap_room, **kwargs):
        violations.append(
            f"claimed allowed incoming {claimed} does not itself fit "
            f"against outgoing {outgoing}")
    if witness_incoming_fits(
            claimed + 1, outgoing, over_apron1, cap_room, **kwargs):
        violations.append(
            f"claimed allowed incoming {claimed} is not maximal: "
            f"{claimed + 1} still fits against outgoing {outgoing}")
    return violations


def validate_outgoing_needed_witness(
        incoming: int, over_apron1: bool, claimed_needed: int,
        cap_room: int = 0, *, season: str = "2026-27",
        lines: dict[str, Any] | None = None,
        apron_match_percent: int = 100) -> list[str]:
    violations: list[str] = []
    kwargs: dict[str, Any] = {"season": season, "lines": lines,
              "apron_match_percent": apron_match_percent}
    claimed = int(claimed_needed)
    incoming = int(incoming or 0)
    if claimed < 0:
        violations.append(f"claimed needed outgoing {claimed} is negative")
        return violations
    if incoming <= 0:
        if claimed != 0:
            violations.append(
                f"claimed needed outgoing {claimed} but no incoming "
                "salary requires matching")
        return violations
    if not witness_incoming_fits(
            incoming, claimed, over_apron1, cap_room, **kwargs):
        violations.append(
            f"claimed needed outgoing {claimed} does not cover "
            f"incoming {incoming}")
    if claimed > 0 and witness_incoming_fits(
            incoming, claimed - 1, over_apron1, cap_room, **kwargs):
        violations.append(
            f"claimed needed outgoing {claimed} is not minimal: "
            f"{claimed - 1} already covers incoming {incoming}")
    return violations


def witness_hard_cap_aprons(*, aggregates: bool = False, cash_out: int = 0,
                            prior_tpe: bool = False, snt_tpe: bool = False,
                            is_snt_receiver: bool = False,
                            snt_receiver_apron: str = "first apron",
                            expanded_matching: bool = False,
                            used_ntmle: bool = False, used_bae: bool = False,
                            used_tmle: bool = False,
                            signed_high_salary_waived_player: bool = False
                            ) -> list[str]:
    aprons: list[str] = []

    def add(apron: str) -> None:
        if apron not in aprons:
            aprons.append(apron)

    if aggregates:
        add("second apron")
    if cash_out:
        add("second apron")
    if prior_tpe:
        add("first apron")
    if snt_tpe:
        add("second apron")
    if is_snt_receiver:
        add(snt_receiver_apron)
    if expanded_matching:
        add("first apron")
    if used_ntmle:
        add("first apron")
    if used_bae:
        add("first apron")
    if used_tmle:
        add("second apron")
    if signed_high_salary_waived_player:
        add("first apron")
    return aprons


def validate_hard_cap_witness(
        payroll_after: int, result: dict[str, Any], *,
        lines: dict[str, Any], **triggers: Any) -> list[str]:
    violations: list[str] = []
    line_keys = {"first apron": "apron1", "second apron": "apron2"}
    expected_aprons = witness_hard_cap_aprons(**triggers)
    actual_aprons = list(result.get("aprons") or [])
    if sorted(actual_aprons) != sorted(expected_aprons):
        violations.append(
            f"hard-cap aprons {actual_aprons} do not match the "
            f"trigger-witness aprons {expected_aprons}")
    expected_violations = sorted(
        apron for apron in expected_aprons
        if int(payroll_after) > int(lines[line_keys[apron]]))
    actual_violations = sorted(result.get("violations") or [])
    if actual_violations != expected_violations:
        violations.append(
            f"hard-cap violations {actual_violations} do not match the "
            f"payroll-witness violations {expected_violations} at "
            f"payroll {payroll_after}")
    joined = str(result.get("hard_cap") or "")
    reconstructed = "+".join(actual_aprons)
    if joined != reconstructed:
        violations.append(
            f"hard_cap string {joined!r} is not the join of the "
            f"apron list {actual_aprons}")
    if actual_violations and not list(result.get("issues") or []):
        violations.append(
            "hard-cap violations exist but no prohibition issues "
            "were emitted")
    return violations


def used_expanded_matching(incoming: int, outgoing: int,
                           cap_room: int = 0,
                           cushion: int = TPE_CUSHION) -> bool:
    if outgoing <= 0 or incoming <= outgoing:
        return False
    if incoming <= outgoing + cushion:
        return False
    if cap_room > 0 and incoming <= outgoing + cap_room + cushion:
        return False
    return True


def matching_election(incoming: int, outgoing: int, cap_room: int = 0,
                      cushion: int = TPE_CUSHION, outgoing_count: int = 1,
                      expanded_matching: bool = False,
                      uses_declared_tpe: bool = False,
                      transition_tpe: bool = False,
                      aggregation_used: bool | None = None) -> dict[str, Any]:
    aggregated = (outgoing_count > 1 if aggregation_used is None
                  else aggregation_used)
    simultaneous = ("aggregated_standard" if aggregated
                    else "standard_simultaneous")
    if incoming <= 0:
        base = "no_salary_matching"
    elif expanded_matching:
        base = "expanded"
    elif cap_room > 0 and incoming <= outgoing + cap_room + cushion:
        base = "cap_room"
    elif outgoing > 0 and incoming <= outgoing + cushion:
        base = simultaneous
    elif transition_tpe and outgoing > 0:
        base = "transition_tpe"
    elif uses_declared_tpe and outgoing > 0:
        base = simultaneous
    elif uses_declared_tpe:
        base = "declared_tpe"
    elif outgoing > 0 and incoming > outgoing + cushion:
        base = "expanded"
    else:
        base = "no_available_structure"
    mechanisms = [base]
    if uses_declared_tpe and base != "declared_tpe":
        mechanisms.append("declared_tpe")
    notes = {
        "standard_simultaneous": (
            "inferred least-restrictive simultaneous structure: standard TPE "
            f"matching covers 100% of outgoing salary plus the applicable "
            f"${cushion:,} cushion; no expanded TPE or first-apron "
            "hard-cap trigger"),
        "aggregated_standard": (
            "inferred simultaneous structure: aggregated standard TPE "
            "matching covers 100% of combined outgoing salary plus the "
            f"applicable ${cushion:,} cushion; aggregation is a "
            "second-apron transaction"),
        "cap_room": (
            "inferred structure: cap-room absorption covers the positive "
            "salary surplus under the current room approximation; no "
            "expanded TPE or first-apron hard-cap trigger"),
        "expanded": (
            "inferred least-restrictive simultaneous structure: incoming "
            "salary exceeds the standard TPE 100% plus applicable cushion "
            "band, so expanded TPE matching is required; expanded use is "
            "a first-apron transaction"),
        "declared_tpe": (
            "inferred structure: declared standard TPE use supplies the "
            "matching capacity as a separate non-combined bin"),
        "transition_tpe": (
            "inferred 2023-24 transitional structure: teams above either "
            "apron may take back up to 110% of outgoing salary through the "
            "last day of the 2023-24 regular season"),
        "no_available_structure": (
            "no inferred simultaneous matching structure absorbs the "
            "incoming player salary under the current inputs"),
        "no_salary_matching": (
            "no incoming player salary requires salary matching"),
    }
    note = notes[base]
    if uses_declared_tpe and base != "declared_tpe":
        note += "; declared TPE rows are separate non-combined capacity bins"
    return {"matching_structure": "+".join(mechanisms),
            "matching_mechanisms": mechanisms,
            "expanded_required": bool(expanded_matching),
            "matching_note": note}


def operative_match_rule(rule: str, election: dict[str, Any]) -> str:
    mechanisms = election.get("matching_mechanisms") or []
    selected = str(mechanisms[0] if mechanisms else
                   election.get("matching_structure") or "").split("+", 1)[0]
    if selected == "standard_simultaneous":
        return ("standard TPE matching: 100% of outgoing salary plus "
                "applicable cushion")
    if selected == "aggregated_standard":
        return ("aggregated standard TPE matching: 100% of aggregated "
                "outgoing salary plus applicable cushion")
    if selected == "cap_room":
        return "cap room plus outgoing salary plus $250k (under the cap)"
    if selected == "declared_tpe":
        return "declared TPE capacity: separate non-combined exception bin"
    if selected == "transition_tpe":
        return ("transition TPE matching: 110% of outgoing salary "
                "(2023-24 transitional)")
    if selected == "no_salary_matching":
        return "no salary matching required (no incoming player salary)"
    if selected == "no_available_structure":
        return _NO_AVAILABLE_MATCH_RULE
    return rule


def hard_cap_consequences(team: str, payroll_after: int, *,
                          aggregates: bool = False, cash_out: int = 0,
                          prior_tpe: bool = False, snt_tpe: bool = False,
                          is_snt_receiver: bool = False,
                          snt_receiver_apron: str = "first apron",
                          expanded_matching: bool = False,
                          used_ntmle: bool = False,
                          used_bae: bool = False,
                          used_tmle: bool = False,
                          signed_high_salary_waived_player: bool = False,
                          lines: dict[str, Any]) -> dict[str, Any]:
    triggers: list[tuple[str, str]] = []
    if aggregates:
        triggers.append(("second apron", "aggregation"))
    if cash_out:
        triggers.append(("second apron", "sending cash"))
    if prior_tpe:
        triggers.append(("first apron", "the prior-year traded player exception"))
    if snt_tpe:
        triggers.append(("second apron", "a sign-and-trade generated exception"))
    if is_snt_receiver:
        triggers.append((snt_receiver_apron, "the sign-and-trade"))
    if expanded_matching:
        triggers.append(("first apron", "expanded salary matching"))
    if used_ntmle:
        triggers.append(("first apron", "the non-taxpayer mid-level exception"))
    if used_bae:
        triggers.append(("first apron", "the bi-annual exception"))
    if used_tmle:
        triggers.append(("second apron", "the taxpayer mid-level exception"))
    if signed_high_salary_waived_player:
        triggers.append(("first apron", "the high-salary waived-player signing"))
    aprons: list[str] = []
    causes: dict[str, list[str]] = {}
    for apron, cause in triggers:
        if apron not in aprons:
            aprons.append(apron)
        causes.setdefault(apron, []).append(cause)
    transition = evaluate_hard_cap_transition([], aprons, payroll_after, lines)
    fsm_violations = set(transition["trigger_violations"])
    violations = [apron for apron in aprons if apron in fsm_violations]
    issues: list[str] = []
    if "second apron" in violations:
        second_order = ("aggregation", "sending cash",
                        "the sign-and-trade",
                        "a sign-and-trade generated exception",
                        "the taxpayer mid-level exception")
        second_causes = causes.get("second apron", [])
        second_cause = next((cause for cause in second_order
                             if cause in second_causes), "this deal")
        second_label = _TRIGGER_LABELS.get(second_cause, second_cause)
        issues.append(
            f"{team} cannot use {second_label} because post-trade payroll "
            f"proxy (${payroll_after:,}) would exceed the second apron "
            f"(${lines['apron2']:,}); the transaction is prohibited")
    if "first apron" in violations:
        first_order = ("the sign-and-trade",
                       "the prior-year traded player exception",
                       "expanded salary matching",
                       "the non-taxpayer mid-level exception",
                       "the bi-annual exception",
                       "the high-salary waived-player signing")
        first_causes = causes.get("first apron", [])
        first_cause = next((cause for cause in first_order
                            if cause in first_causes), "this deal")
        first_label = _TRIGGER_LABELS.get(first_cause, first_cause)
        issues.append(
            f"{team} cannot use {first_label} because post-trade payroll "
            f"proxy (${payroll_after:,}) would exceed the first apron "
            f"(${lines['apron1']:,}); the transaction is prohibited")
    return {"hard_cap": "+".join(aprons), "aprons": aprons,
            "causes": causes, "violations": violations, "issues": issues}


def active_hard_cap_failure(payroll_after: int, active_hard_caps: list[str],
                            lines: dict[str, Any],
                            transaction: str = "move") -> str:
    transition = evaluate_hard_cap_transition(
        active_hard_caps or [], [], payroll_after, lines)
    violations = list(transition["active_violations"])
    if "first apron" in violations:
        return (f"post-{transaction} payroll proxy (${payroll_after:,}) exceeds "
                f"the active first apron hard cap (${lines['apron1']:,})")
    if "second apron" in violations:
        return (f"post-{transaction} payroll proxy (${payroll_after:,}) exceeds "
                f"the active second apron hard cap (${lines['apron2']:,})")
    return ""


def salary_matching_issue(team: str, incoming: int, allowed: int, rule: str) -> str:
    return (f"{team} takes back too much salary (${incoming - allowed:,} over the limit). "
            f"${incoming:,} incoming vs ${allowed:,} allowed under {rule}.")


def matching_band(outgoing: int, over_apron1: bool,
                  cap_room: int = 0, *, season: str = "2026-27",
                  lines: dict[str, Any] | None = None,
                  apron_match_percent: int = 100) -> dict[str, Any]:
    amount, rule = allowed_incoming(
        outgoing, over_apron1, cap_room, season=season, lines=lines,
        apron_match_percent=apron_match_percent)
    return {"allowed_incoming": amount, "match_rule": rule}


def frozen_pick_year(season: str) -> int | None:
    m = _re.match(r"(\d{4})", str(season or ""))
    return int(m.group(1)) + FROZEN_PICK_OFFSET + 1 if m else None


def cba_restrictions(state: dict[str, Any], season: str) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    if state["over_apron2"]:
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "trade take-back limited to 100% of outgoing salary"})
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "cannot aggregate player salaries in a trade"})
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "cannot send cash in a trade"})
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "cannot use a traded player exception"})
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "no mid-level or bi-annual exception; veteran minimums only"})
        out.append({"threshold": "second apron", "status": "active",
                    "rule": "cannot sign a player waived during the season whose "
                            "pre-waiver salary exceeded the non-taxpayer mid-level"})
        pick = frozen_pick_year(season)
        if pick:
            out.append({"threshold": "second apron", "status": "active",
                        "rule": f"{pick} first-round pick is frozen and cannot be traded"})
    elif state["over_apron1"]:
        out.append({"threshold": "first apron", "status": "active",
                    "rule": "trade take-back limited to 100% of outgoing salary"})
        out.append({"threshold": "first apron", "status": "active",
                    "rule": "cannot sign a player waived during the season whose "
                            "pre-waiver salary exceeded the non-taxpayer mid-level"})
    if state["over_tax"]:
        out.append({"threshold": "tax", "status": "active",
                    "rule": "luxury tax payer; taxpayer mid-level only "
                            "(no non-taxpayer MLE, no bi-annual)"})
    elif state["over_tax"] is None:
        out.append({"threshold": "tax", "status": "unknown",
                    "rule": "taxpayer status depends on unknown salary amounts"})
    if state["over_apron2"] is None:
        out.append({"threshold": "second apron", "status": "unknown",
                    "rule": "second-apron restrictions depend on unknown salary amounts"})
    elif not state["over_apron2"]:
        out.append({"threshold": "second apron", "status": "trigger",
                    "rule": "aggregating salaries, sending cash, or using a "
                            "sign-and-trade generated exception in a deal "
                            "hard-caps the team at the second apron"})
    if state["over_apron1"] is None:
        out.append({"threshold": "first apron", "status": "unknown",
                    "rule": "first-apron restrictions depend on unknown salary amounts"})
    elif not state["over_apron1"]:
        out.append({"threshold": "first apron", "status": "trigger",
                    "rule": "acquiring a sign-and-traded player, using expanded "
                            "salary matching, or using the non-taxpayer mid-level "
                            "or bi-annual exception hard-caps the team at the "
                            "first apron"})
    cap_room = state.get("cap_room")
    if cap_room is None:
        out.append({"threshold": "cap", "status": "unknown",
                    "rule": "cap-room operating mode depends on unknown salary amounts"})
    elif cap_room > 0:
        out.append({"threshold": "cap", "status": "active",
                    "rule": "operating with cap room; exceptions unavailable "
                            "until room is used"})
    return out


def roster_issues(roster_count: int) -> list[str]:
    if roster_count > 15:
        return [f"roster would be {roster_count} players - must trim to 15"]
    if roster_count < 14:
        return [f"roster would be {roster_count} players - must be at 14 "
                "within two weeks"]
    return []


def scenario_trace(pay_before: int, moves: list[dict[str, Any]],
                   start_detail: str = "committed payroll") -> dict[str, Any]:
    rows = [{"step": 0, "kind": "payroll", "detail": start_detail,
             "delta": 0, "payroll": pay_before}]
    pay = pay_before
    step = 1
    for move in moves:
        amount = int(move.get("amount") or 0)
        delta = -amount if move.get("kind") in ("trade_out", "waive") else amount
        pay += delta
        row = {"step": step, "kind": str(move.get("kind") or "move"),
               "detail": str(move.get("detail") or move.get("label") or ""),
               "delta": delta, "payroll": pay}
        for key in ("player", "dead_cap", "guaranteed", "stretch_years",
                    "stretched_amount", "stretched_dead_cap", "stretched_installments",
                    "waiver_window",
                    "waiver_date", "waiver_date_defaulted", "estimate_basis",
                    "validation"):
            if key in move:
                row[key] = move[key]
        rows.append(row)
        step += 1
    return {"steps": rows, "pay_after": pay, "next_step": step}
