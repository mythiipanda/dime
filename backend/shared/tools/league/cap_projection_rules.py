import re as _re
from datetime import date as _date, datetime as _dt
from typing import Any

from ..signing_rules import minimum_salary
from .cap_sheet import cap_lines_for_season

_SEASON_RE = _re.compile(r"^(\d{4})-(\d{2})$")
_PROTECTED_COL_RE = _re.compile(r"^(?:PROTECTED|PROTECTION|GUARANTEED)_(\d{4})_(\d{2})$")
_TRIGGER_COL_RE = _re.compile(r"^(?:GUARANTEE_TRIGGER|PROTECTION_TRIGGER|VESTS_ON)_(\d{4})_(\d{2})$")
_EAPS_2026_27 = 15_163_000


def _season_start(season: str) -> int | None:
    match = _SEASON_RE.fullmatch(str(season or ""))
    return int(match.group(1)) if match else None


def _parse_date(value: object) -> _date | None:
    text = str(value or "").strip()
    if not _re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return None
    try:
        return _dt.strptime(text, "%Y-%m-%d").date()
    except ValueError:
        return None


def _money(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    amount = int(value)
    return amount if amount >= 0 else None


def _protection_entry(value: object) -> dict[str, Any] | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return {"amount": int(value), "unvested_amount": 0, "vesting_date": None}
    if not isinstance(value, dict):
        return None
    amount = _money(value.get("amount", value.get("protected_amount", value.get("salary"))))
    if amount is None:
        return None
    unvested = _money(value.get("unvested_amount", value.get("base_amount", 0)))
    trigger = (value.get("vesting_date") or value.get("trigger_date")
               or value.get("guarantee_date") or value.get("vests_on"))
    return {"amount": amount, "unvested_amount": int(unvested or 0),
            "vesting_date": str(trigger or "") or None}


def normalize_protection_schedule(raw: object) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    items: list[tuple[object, object]] = []
    if isinstance(raw, dict):
        items = list(raw.items())
    elif isinstance(raw, list):
        items = [(entry.get("season") if isinstance(entry, dict) else None, entry)
                 for entry in raw]
    for season, value in items:
        label = str(season or "")
        if not _SEASON_RE.fullmatch(label):
            continue
        entry = _protection_entry(value)
        if entry is not None:
            out[label] = entry
    return out


def row_protection_schedule(row: dict[str, Any]) -> dict[str, dict[str, Any]]:
    amounts: dict[str, Any] = {}
    triggers: dict[str, Any] = {}
    for key, value in row.items():
        amount_match = _PROTECTED_COL_RE.fullmatch(str(key).upper())
        if amount_match:
            amounts[f"{amount_match.group(1)}-{amount_match.group(2)}"] = value
            continue
        trigger_match = _TRIGGER_COL_RE.fullmatch(str(key).upper())
        if trigger_match:
            triggers[f"{trigger_match.group(1)}-{trigger_match.group(2)}"] = value
    schedule: dict[str, dict[str, Any]] = {}
    for season, value in amounts.items():
        amount = _money(value)
        if amount is None:
            continue
        schedule[season] = {"amount": amount, "unvested_amount": 0,
                            "vesting_date": str(triggers.get(season) or "") or None}
    return schedule


def _counted_contract_seasons(salary_by_season: dict[str, Any], option_years: dict[str, Any],
                              target: str) -> list[str]:
    return [season for season in sorted(salary_by_season)
            if season >= target and int(salary_by_season.get(season) or 0) > 0
            and str(option_years.get(season) or "").lower() != "team"]


def _vested_amount(entry: dict[str, Any], waiver_date: str | None) -> tuple[int, bool]:
    trigger = _parse_date(entry.get("vesting_date"))
    if trigger is None:
        return int(entry.get("amount") or 0), True
    actual = _parse_date(waiver_date)
    if actual is None:
        return int(entry.get("unvested_amount") or 0), False
    if actual < trigger:
        return int(entry.get("unvested_amount") or 0), True
    return int(entry.get("amount") or 0), True


def protection_allocation(salary_by_season: dict[str, Any], option_years: dict[str, Any],
                          guaranteed: object, target: str,
                          declared: dict[str, dict[str, Any]] | None = None,
                          waiver_date: str | None = None) -> dict[str, Any]:
    counted = _counted_contract_seasons(salary_by_season, option_years, target)
    declared = declared or {}
    unknown_timing = False
    if declared:
        allocation: dict[str, int] = {}
        for season in counted:
            entry = declared.get(season)
            if entry is None:
                allocation[season] = 0
                continue
            amount, date_known = _vested_amount(entry, waiver_date)
            allocation[season] = amount
            unknown_timing = unknown_timing or not date_known
        exact = all(season in declared for season in counted) and not unknown_timing
        basis = ("exact declared protection schedule with date-sensitive vesting"
                 if exact else "declared protection schedule with unresolved or missing components")
        return {"allocation": allocation, "exact": exact, "basis": basis,
                "counted_seasons": counted}
    total_salary = sum(int(salary_by_season.get(season) or 0) for season in counted)
    guaranteed_amount = total_salary if guaranteed is None else max(0, int(guaranteed or 0))
    if guaranteed_amount >= total_salary:
        return {"allocation": {season: int(salary_by_season.get(season) or 0)
                               for season in counted},
                "exact": True, "basis": "fully protected salary schedule",
                "counted_seasons": counted}
    remaining = guaranteed_amount
    allocation = {}
    for season in counted:
        amount = min(int(salary_by_season.get(season) or 0), remaining)
        allocation[season] = amount
        remaining -= amount
    return {"allocation": allocation, "exact": False,
            "basis": ("aggregate protected pool allocated in salary-sheet year order; "
                      "the contract's per-season protection schedule is unavailable"),
            "counted_seasons": counted}


def equal_installments(amount: int, years: int) -> int:
    if years <= 0:
        return 0
    return int(round(int(amount) / int(years)))


def compensation_map(raw: dict[str, Any], seasons: list[str]) -> dict[str, int]:
    explicit = (raw.get("subsequent_compensation_by_season")
                or raw.get("compensation_by_season") or {})
    out: dict[str, int] = {}
    if isinstance(explicit, dict):
        for season, value in explicit.items():
            amount = _money(value)
            if amount is not None and str(season) in seasons:
                out[str(season)] = amount
    scalar = _money(raw.get("subsequent_compensation",
                            raw.get("subsequent_salary", raw.get("new_salary"))))
    if scalar is not None and not out:
        out = {season: scalar for season in seasons}
    return out


def service_years_at_termination(con, player: str, season: str) -> int | None:
    try:
        rows = con.execute(
            "SELECT DISTINCT season FROM silver_hist_player_seasons "
            "WHERE LOWER(player_name) = LOWER(?)", [player]).fetchall()
    except Exception:
        return None
    end_year = (_season_start(season) or 0) + 1
    years = set()
    for row in rows:
        try:
            value = int(row[0])
        except (TypeError, ValueError):
            continue
        year = value + 1 if value < 10000 else int(str(value)[:4]) + 1
        if year <= end_year:
            years.add(year)
    return len(years) if years else None


def setoff_amount(compensation: int, years_of_service: int, termination_season: str,
                  lines: dict[str, Any] | None) -> tuple[int, int]:
    minimum_years = 0 if int(years_of_service) == 0 else 1
    minimum = minimum_salary(minimum_years, termination_season, lines)
    if minimum is None:
        return 0, 0
    excess = max(0, int(compensation) - int(minimum))
    return (excess + 1) // 2, int(minimum)


def _half_up(value: float) -> int:
    return int(value + 0.5)


def estimated_average_player_salary(season: str) -> tuple[int, str]:
    start = _season_start(season)
    if start is None or start <= 2026:
        return _EAPS_2026_27, "league-reported 2026-27 estimated average player salary"
    value = _EAPS_2026_27
    for _ in range(start - 2026):
        value = _half_up(value * 1.045)
    return value, ("2026-27 league-reported estimated average player salary projected "
                   "forward at 104.5% per season; projection convention not league-verified")


def extension_family(raw: dict[str, Any], contract_type: object = "") -> str:
    declared = str(raw.get("extension_type") or raw.get("extension_kind")
                   or raw.get("type") or "").strip().lower().replace("-", "_").replace(" ", "_")
    if declared in ("rookie", "rookie_scale", "rookie_scale_extension"):
        return "rookie_scale"
    if declared in ("veteran", "veteran_extension"):
        return "veteran"
    if bool(raw.get("rookie_scale")):
        return "rookie_scale"
    return "rookie_scale" if "rookie" in str(contract_type or "").lower() else "veteran"


def _truthy_flag(raw: dict[str, Any], *names: str) -> bool:
    for name in names:
        if name in raw:
            value = raw.get(name)
            if isinstance(value, str):
                return value.strip().lower() in ("1", "true", "yes", "met")
            return bool(value)
    return False


def rookie_max_percentage(raw: dict[str, Any]) -> tuple[int, str]:
    criteria = _truthy_flag(raw, "higher_max_criteria_met", "higher_max_criteria",
                            "meets_higher_max_criteria")
    explicit = raw.get("max_percentage", raw.get("percentage_of_cap"))
    if isinstance(explicit, (int, float)) and not isinstance(explicit, bool):
        percentage = int(explicit)
        ceiling = 30 if criteria else 25
        return min(percentage, ceiling), ("explicit negotiated percentage bounded by "
                                          "higher-max-criteria eligibility")
    return (30 if criteria else 25), ("higher max criteria met; negotiated 30% tier"
                                      if criteria else "higher max criteria not declared; ordinary 25% rookie-scale ceiling")


def _extension_service_years(con, raw: dict[str, Any], player: object, start: str) -> tuple[int, bool]:
    for key in ("years_of_service_at_extension", "years_of_service", "service_years"):
        value = raw.get(key)
        if isinstance(value, int) and value >= 0:
            return value, False
    derived = service_years_at_termination(con, str(player or ""), start)
    if derived is not None:
        return derived, False
    return 10, True


def _articleII_extension_ceiling(con, raw: dict[str, Any], base: dict[str, Any],
                                 start: str, final_salary: int) -> dict[str, Any]:
    lines_result = cap_lines_for_season(con, start)
    if not lines_result.get("ok"):
        return {"error": str(lines_result.get("error"))}
    years, service_assumed = _extension_service_years(con, raw, base.get("player"), start)
    percentage = 25 if years < 7 else 30 if years < 10 else 35
    cap = int(lines_result["lines"]["cap"])
    percentage_ceiling = _half_up(cap * percentage / 100)
    final_salary_ceiling = _half_up(final_salary * 1.05)
    maximum = max(percentage_ceiling, final_salary_ceiling)
    service_note = ("years of service were not derivable, so the least restrictive 35% tier bounds validation; "
                    if service_assumed else "")
    return {"maximum": maximum, "percentage": percentage, "years_of_service": years,
            "service_assumed": service_assumed, "cap": cap,
            "percentage_ceiling": percentage_ceiling,
            "final_salary_ceiling": final_salary_ceiling,
            "cap_lines_exact": bool(lines_result.get("exact")),
            "cap_lines_source": lines_result.get("source"),
            "basis": (f"Article II greater of {percentage}% of the {start} salary cap "
                      f"({percentage_ceiling:,}) and 105% of final original-term salary "
                      f"({final_salary_ceiling:,}); {service_note}")}


def extension_maximum(con, raw: dict[str, Any], base: dict[str, Any], start: str,
                      target: str, contract_type: object = "") -> dict[str, Any]:
    family = extension_family(raw, contract_type)
    final_salary = int((base.get("salary_by_season") or {}).get(base.get("end"))
                       or base.get("amount") or 0)
    if family == "rookie_scale":
        lines_result = cap_lines_for_season(con, start)
        if not lines_result.get("ok"):
            return {"family": family, "error": str(lines_result.get("error"))}
        percentage, basis = rookie_max_percentage(raw)
        cap = int(lines_result["lines"]["cap"])
        maximum = _half_up(cap * percentage / 100)
        return {"family": family, "maximum": maximum, "percentage": percentage,
                "basis": basis + f"; {start} salary cap {cap:,}",
                "cap_season": start, "cap_lines_exact": bool(lines_result.get("exact")),
                "cap_lines_source": lines_result.get("source")}
    eaps, eaps_basis = estimated_average_player_salary(target)
    articleII = _articleII_extension_ceiling(con, raw, base, start, final_salary)
    if articleII.get("error"):
        return {"family": family, "error": str(articleII["error"])}
    salary_max = _half_up(final_salary * 1.4)
    eaps_max = _half_up(eaps * 1.4)
    article_vii_max = max(salary_max, eaps_max)
    maximum = min(article_vii_max, int(articleII["maximum"]))
    controlling = ("Article II maximum-salary ceiling" if int(articleII["maximum"]) < article_vii_max
                   else "Article VII 140% extension formula")
    return {"family": family, "maximum": maximum,
            "basis": (f"lesser of the Article VII greater of 140% of final-year salary "
                      f"{final_salary:,} and 140% of estimated average player salary {eaps:,} "
                      f"({article_vii_max:,}) and the {articleII['basis']}"
                      f"{controlling} controls; {eaps_basis}"),
            "final_year_salary": final_salary, "eaps": eaps,
            "articleII_maximum": int(articleII["maximum"]),
            "articleII_percentage": int(articleII["percentage"]),
            "years_of_service": int(articleII["years_of_service"]),
            "cap_lines_exact": bool(articleII.get("cap_lines_exact")) and not articleII.get("service_assumed"),
            "cap_lines_source": articleII.get("cap_lines_source")}
