from fractions import Fraction
from typing import Any, Callable

SIGNING_INPUT_KEYS = frozenset({
    "kind", "player", "label", "season", "amount", "years", "mechanism",
    "unlikely_bonus", "years_of_service", "prior_salary", "salary_schedule",
    "signing_date", "exception_state", "prior_team", "free_agent_status",
    "restricted_free_agent", "replaces_cap_hold", "offer_sheet",
    "maximum_qualifying_offer", "maximum_qualifying_offer_received",
    "raise_basis", "higher_max_criteria_met", "option_dependency",
    "option_decision",
})

FREE_AGENT_STATUS_ALIASES = {
    "unknown": "unknown",
    "unrestricted": "unrestricted",
    "unrestricted_free_agent": "unrestricted",
    "ufa": "unrestricted",
    "restricted": "restricted",
    "restricted_free_agent": "restricted",
    "rfa": "restricted",
    "bird": "qualifying_veteran",
    "full_bird": "qualifying_veteran",
    "qualifying": "qualifying_veteran",
    "qualifying_veteran": "qualifying_veteran",
    "qualifying_veteran_free_agent": "qualifying_veteran",
    "early_bird": "early_qualifying_veteran",
    "early_qualifying": "early_qualifying_veteran",
    "early_qualifying_veteran": "early_qualifying_veteran",
    "early_qualifying_veteran_free_agent": "early_qualifying_veteran",
    "non_bird": "non_qualifying_veteran",
    "non_qualifying": "non_qualifying_veteran",
    "non_qualifying_veteran": "non_qualifying_veteran",
    "non_qualifying_veteran_free_agent": "non_qualifying_veteran",
}
RAISE_BASIS_ALIASES = {
    "bird": "bird",
    "full_bird": "bird",
    "early_bird": "bird",
    "qualifying": "bird",
    "qualifying_veteran": "bird",
    "early_qualifying": "bird",
    "early_qualifying_veteran": "bird",
    "non_bird": "non_bird",
    "non_qualifying": "non_bird",
    "non_qualifying_veteran": "non_bird",
    "unknown": "unknown",
}
OPTION_DEPENDENCY_VALUES = {
    "none", "not_required", "player_option", "team_option",
    "early_termination_option", "unknown",
}
OPTION_DECISION_VALUES = {
    "not_required", "declined", "exercised", "pending", "unknown",
}
BIRD_RAISE_EXCEPTION_MECHANISMS = {"bae", "ntmle", "tmle", "room_exception"}


def exact_fraction(value: Fraction) -> int | str:
    if value.denominator == 1:
        return value.numerator
    return f"{value.numerator}/{value.denominator}"


def money_text(value: Fraction | int) -> str:
    amount = value if isinstance(value, Fraction) else Fraction(value, 1)
    cents = amount * 100
    whole_cents = cents.numerator // cents.denominator
    dollars, cent_part = divmod(whole_cents, 100)
    if cent_part:
        return f"${dollars:,}.{cent_part:02d}"
    return f"${dollars:,}"


def _strict_integer(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return None


def initial_exception_state(seed: dict[str, Any] | None = None) -> dict[str, Any]:
    state = {
        "ntmle_used": 0, "tmle_used": 0, "bae_used": 0, "room_used": 0,
        "bae_used_prior_cap_year": False, "operating_mode": "unknown",
    }
    if not isinstance(seed, dict):
        return state
    for key in ("ntmle_used", "tmle_used", "bae_used", "room_used"):
        value = _strict_integer(seed.get(key, 0))
        if value is not None and value >= 0:
            state[key] = value
    state["bae_used_prior_cap_year"] = bool(seed.get("bae_used_prior_cap_year", False))
    mode = str(seed.get("operating_mode") or "unknown").strip().lower()
    if mode in ("unknown", "over_cap", "below_cap"):
        state["operating_mode"] = mode
    return state


EXCEPTION_STATE_NUMERIC_KEYS = ("ntmle_used", "tmle_used", "bae_used", "room_used")
EXCEPTION_STATE_KEYS = EXCEPTION_STATE_NUMERIC_KEYS + (
    "bae_used_prior_cap_year", "operating_mode")


def normalize_exception_state_input(raw: Any) -> tuple[dict[str, Any] | None, list[str]]:
    if not isinstance(raw, dict):
        return None, ["exception_state must be an object"]
    errors: list[str] = []
    state = initial_exception_state()
    for key in raw:
        if key not in EXCEPTION_STATE_KEYS:
            errors.append(f"unknown exception_state key '{key}'")
    for key in EXCEPTION_STATE_NUMERIC_KEYS:
        if key not in raw:
            continue
        value = _strict_integer(raw.get(key))
        if value is None or value < 0:
            errors.append(f"exception_state.{key} must be a non-negative integer")
        else:
            state[key] = value
    if "bae_used_prior_cap_year" in raw:
        if isinstance(raw.get("bae_used_prior_cap_year"), bool):
            state["bae_used_prior_cap_year"] = bool(raw["bae_used_prior_cap_year"])
        else:
            errors.append("exception_state.bae_used_prior_cap_year must be a boolean")
    if "operating_mode" in raw:
        mode = str(raw.get("operating_mode") or "").strip().lower()
        if mode in ("unknown", "over_cap", "below_cap"):
            state["operating_mode"] = mode
        else:
            errors.append("exception_state.operating_mode must be unknown, over_cap, or below_cap")
    return (None if errors else state), errors


def _strict_bool(raw: dict[str, Any], key: str, errors: list[str]) -> bool | None:
    if key not in raw or raw.get(key) is None:
        return None
    if isinstance(raw.get(key), bool):
        return bool(raw[key])
    errors.append(f"{key} must be a boolean")
    return None


def _normalized_token(value: Any) -> str:
    return str(value or "").strip().lower().replace("-", "_").replace(" ", "_")


def _free_agent_status(raw: dict[str, Any], errors: list[str]) -> tuple[str, bool]:
    declared = "free_agent_status" in raw and raw.get("free_agent_status") not in (None, "")
    if not declared:
        status = "unknown"
    else:
        token = _normalized_token(raw.get("free_agent_status"))
        status = FREE_AGENT_STATUS_ALIASES.get(token, "")
        if not status:
            errors.append(f"unknown free_agent_status '{token}'")
            status = "unknown"
    restricted_flag = _strict_bool(raw, "restricted_free_agent", errors)
    if restricted_flag is True and status in ("unknown", "restricted"):
        status = "restricted"
    elif restricted_flag is True:
        errors.append("restricted_free_agent=true conflicts with free_agent_status")
    elif restricted_flag is False and status == "restricted":
        errors.append("restricted_free_agent=false conflicts with free_agent_status")
    return status, declared or restricted_flag is not None


def _enum_value(raw: dict[str, Any], key: str, values: set[str],
                errors: list[str]) -> str | None:
    if key not in raw or raw.get(key) in (None, ""):
        return None
    token = _normalized_token(raw.get(key))
    if token in values:
        return token
    errors.append(f"{key} must be one of {', '.join(sorted(values))}")
    return None


def _maximum_qualifying_offer(raw: dict[str, Any], errors: list[str]) -> tuple[bool | None, int | None]:
    received = _strict_bool(raw, "maximum_qualifying_offer_received", errors)
    amount = None
    if "maximum_qualifying_offer" in raw and raw.get("maximum_qualifying_offer") is not None:
        parsed = _strict_integer(raw.get("maximum_qualifying_offer"))
        if parsed is None or parsed <= 0:
            errors.append("maximum_qualifying_offer must be a positive integer dollar amount")
        else:
            amount = parsed
    if amount is not None:
        if received is False:
            errors.append("maximum_qualifying_offer amount conflicts with maximum_qualifying_offer_received=false")
        received = True
    return received, amount


def normalize_declared_context(raw: dict[str, Any], errors: list[str]) -> dict[str, Any]:
    prior_team = None
    if raw.get("prior_team") not in (None, ""):
        if isinstance(raw.get("prior_team"), str):
            prior_team = raw["prior_team"].strip()
        else:
            errors.append("prior_team must be a team abbreviation string")
    status, status_declared = _free_agent_status(raw, errors)
    raise_basis = None
    if raw.get("raise_basis") not in (None, "", "auto"):
        token = _normalized_token(raw.get("raise_basis"))
        raise_basis = RAISE_BASIS_ALIASES.get(token)
        if raise_basis is None:
            errors.append(f"unknown raise_basis '{token}'")
    mqo_received, mqo_amount = _maximum_qualifying_offer(raw, errors)
    return {
        "prior_team": prior_team,
        "free_agent_status": status,
        "free_agent_status_declared": status_declared,
        "offer_sheet_declared": _strict_bool(raw, "offer_sheet", errors),
        "maximum_qualifying_offer_received": mqo_received,
        "maximum_qualifying_offer_amount": mqo_amount,
        "raise_basis_input": raise_basis,
        "higher_max_criteria_met": _strict_bool(raw, "higher_max_criteria_met", errors),
        "option_dependency": _enum_value(
            raw, "option_dependency", OPTION_DEPENDENCY_VALUES, errors),
        "option_decision": _enum_value(
            raw, "option_decision", OPTION_DECISION_VALUES, errors),
    }


def _same_team(left: str | None, right: str | None) -> bool | None:
    if not left or not right:
        return None
    return left.strip().upper() == right.strip().upper()


def enrich_free_agent_context(move: dict[str, Any], team: str) -> list[str]:
    prior_match = _same_team(move.get("prior_team"), team)
    status = str(move.get("free_agent_status") or "unknown")
    restricted = status == "restricted"
    offer = move.get("offer_sheet_declared")
    offer_basis = "explicit" if offer is not None else "not_declared"
    if offer is None:
        if restricted and prior_match is False:
            offer = True
            offer_basis = "inferred_restricted_free_agent_prior_team_mismatch"
        elif restricted and prior_match is True:
            offer = False
            offer_basis = "inferred_prior_team_resigning"
        elif not restricted:
            offer = False
            offer_basis = "not_a_declared_restricted_free_agent"
    errors = []
    if offer is True and prior_match is True:
        errors.append("offer_sheet=true conflicts with prior_team matching the signing team")
    context = {
        "prior_team": move.get("prior_team"),
        "prior_team_matches_signing_team": prior_match,
        "free_agent_status": status,
        "free_agent_status_declared": bool(move.get("free_agent_status_declared")),
        "restricted_free_agent": restricted,
        "offer_sheet": offer,
        "offer_sheet_basis": offer_basis,
        "maximum_qualifying_offer_received": move.get("maximum_qualifying_offer_received"),
        "maximum_qualifying_offer_amount": move.get("maximum_qualifying_offer_amount"),
        "evidence": "caller_declared_unverified" if move.get("free_agent_status_declared") or move.get("prior_team") else "not_declared",
    }
    move["free_agent_context"] = context
    return errors


def evaluate_offer_sheet(move: dict[str, Any]) -> dict[str, Any]:
    context = dict(move.get("free_agent_context") or {})
    offer = context.get("offer_sheet")
    details = {
        "state": "not_applicable", "failure": "", "offer_sheet": offer,
        "required_minimum_years": None,
        "maximum_qualifying_offer_received": move.get("maximum_qualifying_offer_received"),
        "cba_refs": ["Art. XI §5(b)"],
    }
    if offer is not True:
        if offer is None:
            details["state"] = "unknown"
        return details
    years = int(move.get("years") or 0)
    mqo = move.get("maximum_qualifying_offer_received")
    required = 3 if mqo is True else 2 if mqo is False else None
    details["required_minimum_years"] = required
    if years < 2:
        details["state"] = "failed"
        details["failure"] = "restricted free-agent offer sheets must cover more than one season, excluding option years"
    elif required is None and years < 3:
        details["state"] = "unknown"
    elif required is not None and years < required:
        details["state"] = "failed"
        details["failure"] = (
            f"restricted free-agent offer sheet term ({years} seasons) is below "
            f"the required minimum ({required} seasons) because a maximum qualifying offer is outstanding")
    else:
        details["state"] = "passed"
    return details


def evaluate_option_dependency(move: dict[str, Any]) -> dict[str, Any]:
    dependency = move.get("option_dependency")
    decision = move.get("option_decision")
    state = "not_declared"
    failure = ""
    missing_input = ""
    if dependency in ("none", "not_required"):
        state = "satisfied"
    elif dependency == "early_termination_option":
        if decision == "exercised":
            state = "satisfied"
        elif decision == "declined":
            state = "failed"
            failure = "signing is incoherent because the early termination option was declined; the player remains under contract"
        else:
            state = "unknown"
            missing_input = "option_decision"
    elif dependency in ("player_option", "team_option"):
        if decision == "declined":
            state = "satisfied"
        elif decision == "exercised":
            state = "failed"
            failure = f"signing is incoherent because the {dependency.replace('_', ' ')} was exercised; the player remains under contract"
        else:
            state = "unknown"
            missing_input = "option_decision"
    elif decision in ("declined", "exercised"):
        state = "unknown"
        missing_input = "option_dependency"
    elif decision in ("pending", "unknown") or dependency == "unknown":
        state = "unknown"
        missing_input = "option_decision"
    return {
        "state": state, "failure": failure,
        "option_dependency": dependency or "not_declared",
        "option_decision": decision or "not_declared",
        "missing_input": missing_input,
    }


def minimum_reimbursement_fields(move: dict[str, Any],
                                 minimum_salary_fn: Callable[..., int | None],
                                 season: str, lines: dict[str, Any]) -> dict[str, Any]:
    amount = int(move.get("amount") or 0)
    years = int(move.get("years") or 0)
    yos = move.get("years_of_service")
    hit = amount
    two_yos = minimum_salary_fn(2, season, lines) if yos is not None else None
    applies = False
    if yos is not None and years == 1 and yos >= 3 and not move.get("unlikely_bonus"):
        applicable = minimum_salary_fn(int(yos), season, lines)
        applies = applicable == amount and two_yos is not None
    reimbursement = 0
    if applies:
        hit = int(two_yos or 0)
        reimbursement = amount - hit
    return {
        "applies": applies,
        "cash_salary": amount,
        "cap_hit": hit,
        "reimbursement_amount": reimbursement,
        "two_yos_minimum": two_yos,
        "threshold_years_of_service": 3,
        "rule": "one_year_minimum_league_reimbursement" if applies else "not_applicable",
        "cba_refs": ["Art. VII §3(f)", "Art. IV §6(h)"],
    }


def _shape_transitions(schedule: list[int]) -> list[dict[str, int]]:
    rows = []
    for index in range(1, len(schedule)):
        change = int(schedule[index]) - int(schedule[index - 1])
        rows.append({
            "year": index + 1, "salary": int(schedule[index]),
            "change": change, "absolute_change": abs(change),
        })
    return rows


def _raise_basis(move: dict[str, Any], mechanism: str) -> tuple[str, str]:
    explicit = move.get("raise_basis_input")
    if explicit in ("bird", "non_bird"):
        return str(explicit), "caller_declared"
    if mechanism in BIRD_RAISE_EXCEPTION_MECHANISMS:
        return "non_bird", "exception_contracts_use_five_percent"
    context = dict(move.get("free_agent_context") or {})
    prior_match = context.get("prior_team_matches_signing_team")
    status = str(context.get("free_agent_status") or "unknown")
    if prior_match is False:
        return "non_bird", "not_prior_team_signing"
    if prior_match is True and status in ("qualifying_veteran", "early_qualifying_veteran"):
        return "bird", "caller_declared_prior_team_rights_unverified"
    if prior_match is True and status == "non_qualifying_veteran":
        return "non_bird", "caller_declared_non_qualifying_status"
    return "unknown", "insufficient_prior_team_rights_evidence"


def _first_excess(rows: list[dict[str, int]], limit: Fraction) -> dict[str, int] | None:
    return next((row for row in rows if Fraction(row["absolute_change"], 1) > limit), None)


def evaluate_annual_salary_shape(move: dict[str, Any], mechanism: str) -> dict[str, Any]:
    schedule = list(move.get("salary_schedule") or [])
    details: dict[str, Any] = {
        "state": "not_applicable", "failure": "", "basis": "not_applicable",
        "basis_evidence": "not_applicable", "transitions": [],
        "five_percent_limit": None, "eight_percent_limit": None,
        "max_year_over_year_change": None, "missing_input": False,
        "cba_refs": ["Art. VII §5(a)"],
    }
    if int(move.get("years") or 0) <= 1 or mechanism == "minimum":
        return details
    details["basis"], details["basis_evidence"] = _raise_basis(move, mechanism)
    if not schedule:
        details["state"] = "not_represented"
        details["missing_input"] = True
        return details
    first = Fraction(int(schedule[0]), 1)
    five = first * Fraction(5, 100)
    eight = first * Fraction(8, 100)
    rows = _shape_transitions(schedule)
    largest = max((row["absolute_change"] for row in rows), default=0)
    details.update({
        "transitions": rows,
        "five_percent_limit": exact_fraction(five),
        "eight_percent_limit": exact_fraction(eight),
        "max_year_over_year_change": largest,
    })
    if Fraction(largest, 1) <= five:
        details["state"] = "passed"
        return details
    basis = str(details["basis"])
    if basis == "non_bird":
        row = _first_excess(rows, five) or rows[0]
        details["state"] = "failed"
        details["failure"] = (
            f"year {row['year']} salary change {money_text(row['absolute_change'])} exceeds "
            f"the 5% non-Bird annual limit of {money_text(five)} measured from first-year salary")
        return details
    if Fraction(largest, 1) > eight:
        row = _first_excess(rows, eight) or rows[0]
        details["state"] = "failed"
        details["failure"] = (
            f"year {row['year']} salary change {money_text(row['absolute_change'])} exceeds "
            f"the maximum 8% annual limit of {money_text(eight)} measured from first-year salary")
        return details
    if basis == "bird":
        details["state"] = "passed"
    else:
        details["state"] = "unknown"
    return details


def _append_decisive_unknown(rows: list[dict[str, str]], dependency: str,
                             key: str) -> None:
    if not any(row["dependency"] == dependency and row["key"] == key for row in rows):
        rows.append({"dependency": dependency, "key": key, "state": "unknown"})


def merge_unresolved_dependencies(move: dict[str, Any], rows: list[dict[str, str]]) -> None:
    existing = move.setdefault("unresolved_dependencies", [])
    for row in rows:
        if not any(item.get("dependency") == row["dependency"] and item.get("key") == row["key"]
                   for item in existing):
            existing.append(dict(row))


def _missing_schedule_is_decisive(move: dict[str, Any]) -> bool:
    if int(move.get("years") or 0) <= 1 or move.get("salary_schedule"):
        return False
    return True


def decisive_unknown_states(
        move: dict[str, Any], mechanism: str | None = None) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    effective_mechanism = mechanism or str(move.get("mechanism") or "auto")
    annual = dict(move.get("annual_salary_change_validation") or {})
    if annual.get("state") == "unknown":
        _append_decisive_unknown(rows, "annual_salary_change_basis", "raise_basis")
    if _missing_schedule_is_decisive(move):
        dependency = ("minimum_later_year_schedule" if effective_mechanism == "minimum"
                      else "annual_salary_change_schedule")
        _append_decisive_unknown(rows, dependency, "salary_schedule")
    option = dict(move.get("option_dependency_validation") or {})
    if option.get("state") == "unknown":
        option_key = str(option.get("missing_input") or "option_decision")
        option_dependency = ("prior_option_type" if option_key == "option_dependency"
                             else "prior_option_decision")
        _append_decisive_unknown(rows, option_dependency, option_key)
    offer = dict(move.get("offer_sheet_validation") or {})
    if offer.get("state") == "unknown":
        _append_decisive_unknown(rows, "offer_sheet_minimum_term", "maximum_qualifying_offer_received")
    maximum = dict(move.get("maximum_salary_validation") or {})
    maximum_missing = list(maximum.get("missing_inputs") or [])
    for key in maximum_missing:
        if key != "years_of_service":
            _append_decisive_unknown(rows, "higher_max_evidence", key)
    return rows


def legal_outcome_with_decisive_unknowns(
        move: dict[str, Any], mechanism: str) -> str:
    rows = decisive_unknown_states(move, mechanism=mechanism)
    merge_unresolved_dependencies(move, rows)
    return "unknown" if rows else "legal_approximation"


def _max_fractions(move: dict[str, Any], lines: dict[str, Any]) -> tuple[Fraction, Fraction]:
    yos = int(move.get("years_of_service") or 0)
    rate = 25 if yos < 7 else 30 if yos < 10 else 35
    ordinary_cap = Fraction(int(lines["cap"]) * rate, 100)
    prior = move.get("prior_salary")
    prior_amount = Fraction(int(prior) * 105, 100) if prior else Fraction(0, 1)
    ordinary = max(ordinary_cap, prior_amount)
    special = ordinary
    if yos == 4:
        special = max(ordinary, Fraction(int(lines["cap"]) * 30, 100))
    return ordinary, special


def maximum_salary_check(move: dict[str, Any], lines: dict[str, Any]) -> dict[str, Any]:
    details = {
        "state": "unknown", "failure": "", "missing_inputs": [],
        "ordinary_maximum": None, "special_maximum": None,
        "higher_max_criteria_applied": False,
        "higher_max_criteria_met": move.get("higher_max_criteria_met"),
        "higher_max_minimum_years": 4,
        "cba_refs": ["Art. II §7(a)"],
    }
    yos = move.get("years_of_service")
    if yos is None:
        details["missing_inputs"] = ["years_of_service"]
        return details
    ordinary, special = _max_fractions(move, lines)
    details["ordinary_maximum"] = exact_fraction(ordinary)
    details["special_maximum"] = exact_fraction(special)
    amount = Fraction(int(move.get("amount") or 0) + int(move.get("unlikely_bonus") or 0), 1)
    if amount <= ordinary:
        details["state"] = "passed"
        return details
    context = dict(move.get("free_agent_context") or {})
    criteria = move.get("higher_max_criteria_met")
    prior_match = context.get("prior_team_matches_signing_team")
    eligible = int(yos) == 4 and criteria is True and prior_match is True
    higher_max_term_allowed = int(move.get("years") or 0) >= 4
    if int(yos) == 4 and amount <= special and eligible and higher_max_term_allowed:
        details["state"] = "passed"
        details["higher_max_criteria_applied"] = True
        return details
    if (int(yos) == 4 and amount <= special and higher_max_term_allowed
            and criteria is not False and prior_match is not False):
        missing = []
        if criteria is None:
            missing.append("higher_max_criteria_met")
        if prior_match is None:
            missing.append("prior_team")
        details["missing_inputs"] = missing
        return details
    details["state"] = "failed"
    if int(yos) == 4 and amount <= special and eligible and not higher_max_term_allowed:
        details["failure"] = (
            "higher-max contracts above the 25% tier must cover at least four seasons, excluding option years")
        return details
    limit = special if eligible and higher_max_term_allowed else ordinary
    details["failure"] = (
        f"first-year salary plus unlikely bonuses ({money_text(amount)}) exceeds "
        f"the player's applicable Article II maximum ({money_text(limit)})")
    return details
