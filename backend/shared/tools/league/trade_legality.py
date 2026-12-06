import difflib as _dl
import json as _json
import re as _re
from calendar import monthrange
from fractions import Fraction
from itertools import combinations
from datetime import date, timedelta
from functools import lru_cache
from typing import Any

from langchain_core.tools import tool

from ...contracts import canonical_team_abbr
from ..cap_rules import (
    FROZEN_PICK_OFFSET as _CAP_FROZEN_PICK_OFFSET,
    matching_election as _matching_election,
    parse_league_evaluation_date as _parse_evaluation_date,
    payroll_proxy_meta as _payroll_proxy_meta,
    transition_matching_state as _transition_matching_state,
    transition_tpe_active as _transition_tpe_active,
)
from ._helpers import _owned_connection, _pkg, declare_money, _warehouse_tables
from .pick_protections import parse_protection
from .cap_lines import resolve_cap_lines
from .cba_cap import (
    SalaryColumnError,
    _allowed_incoming,
    _apron_state,
    _first_name_compatible,
    _first_token,
    _hard_cap_consequences,
    _locate_player_team,
    _match_trade_player_rows,
    _operative_match_rule,
    _payroll,
    _payroll_source,
    _resolve_team_abbr,
    _salary_date,
    _salary_sheet_rows,
    _stale_candidate_team,
    _used_expanded_matching,
)
from .trade_value import _trade_guard_vintage_error
from ...sources.cba_article_vii import CBA_ARTICLE_VII, TRADE_CASH_CAP_RATE

_STEPIEN_WINDOW = 7
TRADE_CASH_LIMIT_2026_27 = 8_495_000
_TRADE_CASH_CAP_RATE = Fraction(str(TRADE_CASH_CAP_RATE))


def _nearest_thousand(value: Fraction) -> int:
    return int((value + Fraction(500, 1)) / 1000) * 1000


def _trade_cash_limit(season_start: int | None) -> int | None:
    if season_start is None:
        return TRADE_CASH_LIMIT_2026_27
    season = f"{season_start}-{(season_start + 1) % 100:02d}"
    row = CBA_ARTICLE_VII.get(season)
    if row is None:
        return None
    return _nearest_thousand(_TRADE_CASH_CAP_RATE * int(row["cap"]))
_FROZEN_PICK_OFFSET = _CAP_FROZEN_PICK_OFFSET + 1
_TPE_CUSHION = 250_000
_TPE_KINDS = {
    "ordinary": "ordinary",
    "standard": "ordinary",
    "sign_and_trade": "sign_and_trade",
    "sign_and_trade_generated": "sign_and_trade",
    "snt": "sign_and_trade",
    "snt_generated": "sign_and_trade",
}
_SNT_GUARANTEE_DISCLOSURE = (
    "first-season full guarantee required by 2023 CBA Art. VII sec. 8(e)(1) "
    "is not validated")
_SNT_OPTION_YEAR_DISCLOSURE = (
    "years is treated as total declared seasons; non-option seasons cannot be "
    "distinguished, so option-year treatment is unsupported")
_SNT_BYC_DISCLOSURE = (
    "base-year compensation is a salary-only screen: it represents the strict "
    "120%-of-prior-salary raise test and the greater-of prior salary or 50% "
    "of new salary matching branch on a payroll proxy; Salary plus Unlikely "
    "Bonuses, the 120% minimum-salary branch, RFA qualifying-offer amounts, "
    "exact non-qualifying signing capacity, and exact free-agent team-salary "
    "state are not modeled")
_PICK_OWNERSHIP_LIMITATIONS = (
    "protections parse into deterministic conveyance rules but draft-slot "
    "outcomes are unknown at trade time, so protection/swap reconciliation "
    "and pooled/conditional picks are not modeled; same-year multiple firsts are validated only at year grain "
    "because the leg input does not identify the original team of a "
    "same-year first")


def _parse_json_arg(text: str, label: str) -> tuple[Any, str | None]:
    raw = str(text or "").strip()
    if not raw:
        return [], None
    try:
        value = _json.loads(raw)
    except _json.JSONDecodeError:
        return None, (f"{label} must be JSON, got: {raw[:80]}")
    if label == "legs":
        if not isinstance(value, list) or not value:
            return None, "legs must be a non-empty JSON array"
        return value, None
    if not isinstance(value, (list, dict)):
        return None, f"{label} must be a JSON object or array"
    return value, None


def _unknown_keys(raw: dict[str, Any], allowed: set[str]) -> list[str]:
    return sorted(str(key) for key in raw if key not in allowed)


def _unknown_key_error(label: str, raw: dict[str, Any],
                       allowed: set[str]) -> str | None:
    extra = _unknown_keys(raw, allowed)
    if extra:
        return f"{label} has unknown key(s): {', '.join(extra)}"
    return None


def _player_key(value: Any) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _leg_team(value: Any) -> str:
    abbr = _resolve_team_abbr(str(value or ""))
    return canonical_team_abbr(abbr or value)


def _leg_players(leg: dict) -> list[str]:
    raw = leg.get("players", [])
    if isinstance(raw, str):
        return [x.strip() for x in raw.split(",") if x.strip()]
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    return []


def _leg_picks(leg: dict) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for raw in leg.get("picks", []) or []:
        if not isinstance(raw, dict):
            continue
        try:
            year = int(raw.get("year"))
        except (TypeError, ValueError):
            continue
        protection = str(raw.get("protection") or "")
        out.append({"year": year,
                    "round": int(raw.get("round", 1) or 1),
                    "swap": bool(raw.get("swap", False)),
                    "protection": protection,
                    "protection_parsed": parse_protection(protection)})
    return out


def _parse_player_trade_terms(rows: Any) -> tuple[dict[str, dict[str, Any]], str | None]:
    if isinstance(rows, dict):
        rows = [rows]
    allowed = {"player", "trade_kicker_amount", "signed_date",
               "signed_as_free_agent", "acquired_date",
               "acquired_via_exception", "signed_with_prior_team",
               "raise_over_20_percent"}
    out: dict[str, dict[str, Any]] = {}
    for index, raw in enumerate(rows or [], 1):
        label = f"player_trade_terms row {index}"
        if not isinstance(raw, dict):
            return {}, f"{label} is not an object"
        key_error = _unknown_key_error(label, raw, allowed)
        if key_error:
            return {}, key_error
        null_keys = [key for key in allowed if key in raw and raw[key] is None]
        if null_keys:
            return {}, (f"{label} has explicit null for "
                        f"{', '.join(sorted(null_keys))}")
        player = raw.get("player")
        if not isinstance(player, str) or not player.strip():
            return {}, f"{label} needs a non-empty player"
        kicker = raw.get("trade_kicker_amount", 0)
        if kicker is not None:
            kicker = _strict_integer(kicker)
        if kicker is None or kicker < 0:
            return {}, f"{label} trade_kicker_amount must be a non-negative integer"
        signed_flag = raw.get("signed_as_free_agent", False)
        acquired_flag = raw.get("acquired_via_exception", False)
        if not isinstance(signed_flag, bool) or not isinstance(acquired_flag, bool):
            return {}, f"{label} restriction flags must be booleans"
        signed_date = _iso_date(raw.get("signed_date")) if "signed_date" in raw else None
        acquired_date = _iso_date(raw.get("acquired_date")) if "acquired_date" in raw else None
        if "signed_date" in raw and signed_date is None:
            return {}, f"{label} signed_date must be YYYY-MM-DD"
        if "acquired_date" in raw and acquired_date is None:
            return {}, f"{label} acquired_date must be YYYY-MM-DD"
        if signed_flag and signed_date is None:
            return {}, f"{label} signed_as_free_agent needs signed_date"
        if acquired_flag and acquired_date is None:
            return {}, f"{label} acquired_via_exception needs acquired_date"
        key = _player_key(player)
        if key in out:
            return {}, f"player_trade_terms player {player} is declared twice"
        prior_team = raw.get("signed_with_prior_team")
        raise20 = raw.get("raise_over_20_percent")
        for flag, fname in ((prior_team, "signed_with_prior_team"),
                            (raise20, "raise_over_20_percent")):
            if flag is not None and not isinstance(flag, bool):
                return {}, f"{label} {fname} must be a boolean"
        out[key] = {"player": player.strip(),
                    "trade_kicker_amount": kicker,
                    "signed_date": signed_date,
                    "signed_as_free_agent": signed_flag,
                    "acquired_date": acquired_date,
                    "acquired_via_exception": acquired_flag,
                    "signed_with_prior_team": prior_team,
                    "raise_over_20_percent": raise20}
    return out, None


def _validate_player_trade_terms(terms: dict[str, dict[str, Any]],
                                 moves: list[dict[str, Any]]) -> str | None:
    leg_players = [_player_key(player) for move in moves for player in move["players"]]
    for key, term in terms.items():
        count = leg_players.count(key)
        if count != 1:
            return (f"player_trade_terms player {term['player']} must exactly match "
                    "one outgoing player in the legs")
    return None


def _parse_cash_ledger(rows: Any, parties: set[str]
                       ) -> tuple[dict[str, dict[str, int]], str | None]:
    if isinstance(rows, dict):
        rows = [rows]
    allowed = {"team", "sent", "received"}
    out: dict[str, dict[str, int]] = {}
    for index, raw in enumerate(rows or [], 1):
        label = f"cash_ledger row {index}"
        if not isinstance(raw, dict):
            return {}, f"{label} is not an object"
        key_error = _unknown_key_error(label, raw, allowed)
        if key_error:
            return {}, key_error
        null_keys = [key for key in allowed if key in raw and raw[key] is None]
        if null_keys:
            return {}, (f"{label} has explicit null for "
                        f"{', '.join(sorted(null_keys))}")
        team = canonical_team_abbr(_leg_team(raw.get("team")))
        if not team or team not in parties:
            return {}, f"{label} team must be a trade party"
        sent = _strict_integer(raw.get("sent", 0))
        received = _strict_integer(raw.get("received", 0))
        if sent is None or received is None or sent < 0 or received < 0:
            return {}, f"{label} sent and received must be non-negative integers"
        if team in out:
            return {}, f"{label} duplicates team {team}"
        out[team] = {"sent": sent, "received": received}
    return out, None


def _parse_cash(rows: Any, parties: set[str]
                ) -> tuple[list[dict[str, Any]], str | None]:
    if isinstance(rows, dict):
        rows = [rows]
    out: list[dict[str, Any]] = []
    for index, raw in enumerate(rows or [], 1):
        if not isinstance(raw, dict):
            return [], f"cash row {index} is not an object"
        key_error = _unknown_key_error(f"cash row {index}", raw,
                                       {"from", "to", "amount"})
        if key_error:
            return [], key_error
        null_keys = [key for key in ("from", "to", "amount")
                     if key in raw and raw[key] is None]
        if null_keys:
            return [], (f"cash row {index} has explicit null for "
                        f"{', '.join(null_keys)}")
        sender = _leg_team(raw.get("from"))
        receiver = _leg_team(raw.get("to"))
        if not sender or not receiver:
            return [], f"cash row {index} needs from and to teams"
        amount = _strict_integer(raw.get("amount"))
        if amount is None or amount <= 0:
            return [], (f"cash row {index} amount must be a positive "
                        "integer")
        for label, team in (("from", sender), ("to", receiver)):
            if canonical_team_abbr(team) not in parties:
                return [], (f"cash row {index} {label} team {team} is not "
                            "a trade party")
        out.append({"from": sender, "to": receiver, "amount": amount})
    return out, None


def _strict_integer(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value


def _iso_date(value: Any) -> date | None:
    if not isinstance(value, str) or not _re.fullmatch(
            r"\d{4}-\d{2}-\d{2}", value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None



def _nth_weekday(year: int, month: int, weekday: int,
                 occurrence: int) -> date:
    first = date(year, month, 1)
    offset = ((weekday - first.weekday()) % 7) + 7 * (occurrence - 1)
    out = first + timedelta(days=offset)
    if out.month != month:
        raise ValueError(f"no occurrence {occurrence} of weekday {weekday}"
                         f" in {year}-{month:02d}")
    return out


def _last_weekday(year: int, month: int, weekday: int) -> date:
    last = date(year, month, monthrange(year, month)[1])
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def _observed_fixed(year: int, month: int, day: int) -> set[date]:
    actual = date(year, month, day)
    if actual.weekday() == 5:
        return {actual, actual - timedelta(days=1)}
    if actual.weekday() == 6:
        return {actual, actual + timedelta(days=1)}
    return {actual}


def _federal_holidays(year: int) -> set[date]:
    fixed: set[date] = set()
    for month, day in ((1, 1), (6, 19), (7, 4), (11, 11), (12, 25)):
        fixed |= _observed_fixed(year, month, day)
    fixed |= _observed_fixed(year + 1, 1, 1)
    floating = (
        _nth_weekday(year, 1, 0, 3), _nth_weekday(year, 2, 0, 3),
        _last_weekday(year, 5, 0), _nth_weekday(year, 9, 0, 1),
        _nth_weekday(year, 10, 0, 2), _nth_weekday(year, 11, 3, 4),
    )
    return fixed | set(floating)


def _roll_business_deadline(day: date) -> date:
    while day.weekday() >= 5 or day in _federal_holidays(day.year):
        day += timedelta(days=1)
    return day


def _league_year_start(day: date) -> int:
    return day.year if day.month >= 7 else day.year - 1


def _add_months(day: date, months: int) -> date:
    month_index = day.month - 1 + months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


def _next_anniversary(day: date) -> date:
    try:
        return day.replace(year=day.year + 1)
    except ValueError:
        return date(day.year + 1, 2, 28)


def _tpe_dates(raw: dict[str, Any], index: int
               ) -> tuple[date | None, date | None, str | None]:
    origin_date = None
    expiry_date = None
    if "origin_date" in raw:
        origin_date = _iso_date(raw.get("origin_date"))
        if origin_date is None:
            return None, None, f"tpe row {index} origin_date must be YYYY-MM-DD"
    if "expiry_date" in raw:
        expiry_date = _iso_date(raw.get("expiry_date"))
        if expiry_date is None:
            return None, None, f"tpe row {index} expiry_date must be YYYY-MM-DD"
    if (origin_date and expiry_date and expiry_date <= origin_date):
        return None, None, (f"tpe row {index} expiry_date must be after "
                            "origin_date")
    return origin_date, expiry_date, None


def _tpe_origin_year(raw: dict[str, Any]) -> tuple[int | None, str | None]:
    year = None
    if "origin_year" in raw:
        year = _strict_integer(raw.get("origin_year"))
        if year is None:
            return None, "origin_year must be an integer season-start year"
    season_year = None
    if "origin_season" in raw:
        value = raw.get("origin_season")
        match = (_re.fullmatch(r"(\d{4})-(\d{2})", value)
                 if isinstance(value, str) else None)
        if not match:
            return None, "origin_season must be YYYY-YY with consecutive years"
        season_year = int(match.group(1))
        if int(match.group(2)) != (season_year + 1) % 100:
            return None, "origin_season must be YYYY-YY with consecutive years"
    if year is not None and season_year is not None and year != season_year:
        return None, "origin_year and origin_season disagree"
    return year if year is not None else season_year, None


def _parse_tpe(rows: Any) -> tuple[list[dict[str, Any]], str | None]:
    if isinstance(rows, dict):
        rows = [rows]
    out: list[dict[str, Any]] = []
    for index, raw in enumerate(rows or [], 1):
        if not isinstance(raw, dict):
            return [], f"tpe row {index} is not an object"
        key_error = _unknown_key_error(
            f"tpe row {index}", raw,
            {"team", "amount", "kind", "origin_year", "origin_season",
             "origin_date", "expiry_date"})
        if key_error:
            return [], key_error
        null_keys = [key for key in ("amount", "kind", "origin_year",
                                     "origin_season", "origin_date",
                                     "expiry_date")
                     if key in raw and raw[key] is None]
        if null_keys:
            return [], (f"tpe row {index} has explicit null for "
                        f"{', '.join(null_keys)}")
        team = _leg_team(raw.get("team"))
        if not team:
            return [], f"tpe row {index} needs a team"
        amount = _strict_integer(raw.get("amount"))
        if amount is None:
            return [], f"tpe row {index} needs an integer amount"
        if amount <= 0:
            return [], f"tpe row {index} amount must be positive"
        raw_kind = raw.get("kind", "ordinary")
        key = (raw_kind.strip().lower() if isinstance(raw_kind, str) else "")
        key = key.replace("-", "_").replace(" ", "_")
        kind = _TPE_KINDS.get(key)
        if kind is None:
            return [], (f"tpe row {index} kind must be ordinary or "
                        "sign_and_trade")
        origin_year, err = _tpe_origin_year(raw)
        if err:
            return [], f"tpe row {index} {err}"
        origin_date, expiry_date, date_err = _tpe_dates(raw, index)
        if date_err:
            return [], date_err
        if origin_date:
            date_year = _league_year_start(origin_date)
            if origin_year is not None and origin_year != date_year:
                return [], (f"tpe row {index} origin_date does not match "
                            "origin_year/origin_season")
            origin_year = date_year
        typed = "kind" in raw and (
            "origin_year" in raw or "origin_season" in raw
            or "origin_date" in raw)
        out.append({"team": team, "amount": amount, "kind": kind,
                    "origin_year": origin_year, "typed": typed,
                    "origin_date": origin_date, "expiry_date": expiry_date})
    return out, None


def _tpe_status(origin_year: int, season_start: int) -> str:
    if origin_year > season_start:
        return "future"
    if origin_year < season_start - 1:
        return "expired"
    return "current_year" if origin_year == season_start else "prior_year"


def _season_label(season_start: int) -> str:
    return f"{season_start}-{(season_start + 1) % 100:02d}"


def _tpe_expiry(raw: dict[str, Any]) -> tuple[date | None, date | None, bool]:
    expiry = raw["expiry_date"]
    derived = False
    if not expiry and raw["origin_date"]:
        expiry = _next_anniversary(raw["origin_date"])
        derived = True
    if expiry is None:
        return None, None, False
    return expiry, _roll_business_deadline(expiry), derived


def _tpe_timing(raw: dict[str, Any], season_status: str,
                as_of: date | None) -> dict[str, Any]:
    expiry, effective_expiry, derived = _tpe_expiry(raw)
    exact = bool(as_of and (raw["origin_date"] or expiry))
    status = season_status
    if exact:
        if raw["origin_date"] and raw["origin_date"] > as_of:
            status = "future"
        elif effective_expiry and effective_expiry < as_of:
            status = "expired"
    return {"status": status,
            "timing_basis": "exact_date" if exact else "season_approximate",
            "as_of_date": as_of.isoformat() if exact and as_of else None,
            "origin_date": (raw["origin_date"].isoformat()
                            if raw["origin_date"] else None),
            "expiry_date": expiry.isoformat() if expiry else None,
            "effective_expiry_date": (effective_expiry.isoformat()
                                      if effective_expiry else None),
            "expiry_date_derived": derived}


def _seasonize_tpes(rows: list[dict[str, Any]], season_start: int,
                    as_of: date | None) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for raw in rows:
        team = canonical_team_abbr(raw["team"])
        origin = (raw["origin_year"] if raw["origin_year"] is not None
                  else season_start)
        season_status = _tpe_status(origin, season_start)
        item = {"team": team, "amount": raw["amount"],
                "kind": raw["kind"], "origin_year": origin,
                "origin_season": _season_label(origin),
                "legacy_defaults": not raw["typed"],
                **_tpe_timing(raw, season_status, as_of)}
        grouped.setdefault(team, []).append(item)
    return grouped


class _PlacementSearchError(RuntimeError):
    pass


_PLACEMENT_STEP_BUDGET = 100_000


def _placement_fits(salaries: list[int], capacities: list[int],
                    required_bins: int,
                    matching_limit: int | None = None) -> bool:
    ordered = sorted((int(salary or 0) for salary in salaries), reverse=True)
    bin_values = [int(capacity or 0) for capacity in capacities]
    if matching_limit is not None and bin_values:
        bin_values[0] = min(bin_values[0], int(matching_limit))
    positive_total = sum(salary for salary in ordered if salary > 0)
    if positive_total == 0:
        return required_bins == 0
    if required_bins >> len(bin_values):
        return False
    if positive_total > sum(max(0, capacity) for capacity in bin_values):
        return False
    if not bin_values or ordered[0] > max(bin_values):
        return False
    if any((required_bins & (1 << index)) and capacity <= 0
           for index, capacity in enumerate(bin_values)):
        return False
    bins = tuple(bin_values)
    steps = 0

    @lru_cache(maxsize=None)
    def place(index: int, remaining: tuple[int, ...], used: int,
              matching_total: int) -> bool:
        nonlocal steps
        steps += 1
        if steps > _PLACEMENT_STEP_BUDGET:
            raise _PlacementSearchError(
                "salary assignment search exceeded the exact-solver step "
                "budget; reduce simultaneous player or exception bins")
        if index == len(ordered):
            return (used & required_bins) == required_bins
        salary = ordered[index]
        if salary <= 0:
            return place(index + 1, remaining, used, matching_total)
        if all(capacity < salary for capacity in remaining):
            return False
        seen: set[tuple[int, bool, bool, bool]] = set()
        for position, capacity in enumerate(remaining):
            marker = (capacity, position == 0,
                      bool(used & (1 << position)),
                      bool(required_bins & (1 << position)))
            if capacity < salary or marker in seen:
                continue
            seen.add(marker)
            next_matching = (matching_total + salary if position == 0
                             else matching_total)
            if (matching_limit is not None
                    and next_matching > matching_limit):
                continue
            reduced = (remaining[:position] + (capacity - salary,) +
                       remaining[position + 1:])
            if place(index + 1, reduced, used | (1 << position),
                     next_matching):
                return True
        return False

    return place(0, bins, 0, 0)


def _expanded_matching_use(incoming_salaries: list[int], in_total: int,
                           out_eff: int, room_before: int,
                           capacities: list[int],
                           required_bins: int,
                           cushion: int = _TPE_CUSHION) -> bool:
    if not _used_expanded_matching(
            in_total, out_eff, room_before, cushion=cushion):
        return False
    if not capacities:
        return True
    strict_limit = out_eff + cushion
    if room_before > 0:
        strict_limit += room_before
    return not _placement_fits(
        incoming_salaries, [strict_limit] + capacities, required_bins,
        strict_limit)


def _public_tpe(tpe: dict[str, Any], over_apron1: bool) -> dict[str, Any]:
    active = tpe["status"] in ("current_year", "prior_year")
    cushion = 0 if over_apron1 or not active else _TPE_CUSHION
    return {"amount": tpe["amount"], "kind": tpe["kind"],
            "origin_year": tpe["origin_year"],
            "origin_season": tpe["origin_season"],
            "status": tpe["status"], "capacity": tpe["amount"] + cushion,
            "legacy_defaults": tpe["legacy_defaults"],
            "timing_basis": tpe["timing_basis"],
            "as_of_date": tpe["as_of_date"],
            "origin_date": tpe["origin_date"],
            "expiry_date": tpe["expiry_date"],
            "effective_expiry_date": tpe["effective_expiry_date"],
            "expiry_date_derived": tpe["expiry_date_derived"]}


def _parse_snt(value: Any) -> tuple[dict[str, Any] | None, str | None]:
    if value is None:
        return None, None
    if not isinstance(value, dict):
        return None, "sign_and_trade must be a JSON object"
    keys = ("player", "new_salary", "years")
    key_error = _unknown_key_error("sign_and_trade", value, set(keys))
    if key_error:
        return None, key_error
    missing = [key for key in keys if key not in value]
    if missing:
        return None, f"sign_and_trade missing {', '.join(missing)}"
    null_keys = [key for key in keys if value[key] is None]
    if null_keys:
        return None, (f"sign_and_trade has explicit null for "
                      f"{', '.join(null_keys)}")
    player = value["player"]
    if not isinstance(player, str) or not player.strip():
        return None, "sign_and_trade player must be a non-empty string"
    new_salary = _strict_integer(value["new_salary"])
    if new_salary is None or new_salary <= 0:
        return None, "sign_and_trade new_salary must be a positive integer"
    years = _strict_integer(value["years"])
    if years is None or years <= 0:
        return None, "sign_and_trade years must be a positive integer"
    return {"player": player.strip(), "new_salary": new_salary,
            "years": years}, None


def _picks_season(con, cols: set[str] | None = None) -> str:
    if cols is None:
        cols = {r[1] for r in con.execute(
            "PRAGMA table_info(silver_future_picks)").fetchall()}
    if "_season" not in cols:
        return ""
    row = con.execute("select max(_season) from silver_future_picks").fetchone()
    return row[0] if row and row[0] else (_pkg().current_season() or "")


def _picks_vintage(con) -> tuple[str, str]:
    cols = {r[1] for r in con.execute(
        "PRAGMA table_info(silver_future_picks)").fetchall()}
    if "_season" not in cols:
        return "", "unvintaged_fallback"
    return _picks_season(con, cols), "warehouse_vintage"


def _in_stepien_window(year: int, season_start: int) -> bool:
    return season_start < year <= season_start + _STEPIEN_WINDOW


def _pick_inventory(con, season_start: int
                    ) -> tuple[dict[str, set[int]] | None,
                               dict[str, str] | None]:
    tables = _warehouse_tables(con)
    if "silver_future_picks" not in tables:
        return None, None
    held: dict[str, set[int]] = {}
    season, basis = _picks_vintage(con)
    sql = ("select DRAFT_YEAR, ROUND, ORIG_TEAM, STATUS, HELD_BY "
           "from silver_future_picks where ROUND = 1")
    params: list[str] = []
    if basis == "warehouse_vintage":
        sql += " and _season = ?"
        params.append(season)
    rows = con.execute(sql, params).fetchall()
    for year, _rnd, orig, status, held_by in rows:
        y = int(year)
        if not _in_stepien_window(y, season_start):
            continue
        owners: set[str] = set()
        status = str(status or "")
        orig_code = canonical_team_abbr(orig)
        if status in ("own", "swap") and orig_code:
            owners.add(orig_code)
        if status == "traded":
            for holder in str(held_by or "").split(";"):
                holder_code = canonical_team_abbr(holder)
                if holder_code:
                    owners.add(holder_code)
        for team in owners:
            held.setdefault(team, set()).add(y)
    return held, {"season": season, "basis": basis}


def _outgoing_firsts(moves: list[dict[str, Any]]
                     ) -> list[tuple[str, dict[str, Any]]]:
    return [(canonical_team_abbr(move["from"]), pick)
            for move in moves for pick in move["picks"]
            if pick["round"] == 1]


def _player_duplicate_error(moves: list[dict[str, Any]]) -> str | None:
    seen: dict[str, str] = {}
    for move in moves:
        for name in move["players"]:
            key = " ".join(str(name).lower().split())
            if not key:
                continue
            if key in seen:
                return (f"{name} is traded twice in one transaction "
                        f"({seen[key]} and {move['to']}) — a player can only "
                        "have one destination")
            seen[key] = str(move["to"])
    return None


def _pick_duplicate_error(moves: list[dict[str, Any]]) -> str | None:
    seen: set[tuple[str, int]] = set()
    for team, pick in _outgoing_firsts(moves):
        key = (team, pick["year"])
        if key in seen:
            return (f"{team} declares the {pick['year']} first-round pick "
                    "more than once")
        seen.add(key)
    return None


def _pick_ownership_error(moves: list[dict[str, Any]],
                          pick_held: dict[str, set[int]] | None,
                          season_start: int | None) -> str | None:
    if pick_held is None or not season_start:
        return None
    for team, pick in _outgoing_firsts(moves):
        year = pick["year"]
        if not _in_stepien_window(year, season_start):
            continue
        if year not in pick_held.get(team, set()):
            return (f"{team} cannot declare a {year} first-round pick "
                    "it does not own")
    return None


def _stepien_issues(team: str, owned: set[int], season_start: int) -> list[str]:
    issues: list[str] = []
    for y in range(season_start + 1, season_start + _STEPIEN_WINDOW):
        if y not in owned and (y + 1) not in owned:
            issues.append(
                f"{team} would hold no first-round pick in {y} or {y + 1} "
                f"(Stepien rule)")
    return issues


def _salary_season_start(season: str) -> int | None:
    m = _re.match(r"(\d{4})", str(season or ""))
    return int(m.group(1)) if m else None



def _trade_error(error: str, reason: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"tool": "get_trade_legality", "ok": False,
                           "error": error}
    if reason is not None:
        out["reason"] = reason
    return out


def _parse_trade_args(legs: str, cash: str, tpe: str,
                      sign_and_trade: str, player_trade_terms: str,
                      cash_ledger: str) -> tuple[list[Any], str | None]:
    parsed: list[Any] = []
    for label, raw in (("legs", legs), ("cash", cash), ("tpe", tpe),
                       ("sign_and_trade", sign_and_trade),
                       ("player_trade_terms", player_trade_terms),
                       ("cash_ledger", cash_ledger)):
        value, err = _parse_json_arg(raw, label)
        if err:
            return [], err
        parsed.append(value)
    return parsed, None



def _parse_moves(rows: Any) -> tuple[list[dict[str, Any]], str | None]:
    moves: list[dict[str, Any]] = []
    for index, leg in enumerate(rows, 1):
        if not isinstance(leg, dict):
            return [], f"leg {index} is not an object"
        key_error = _unknown_key_error(
            f"leg {index}", leg, {"from", "to", "players", "picks"})
        if key_error:
            return [], key_error
        src = _leg_team(leg.get("from"))
        dst = _leg_team(leg.get("to"))
        if not src or not dst:
            return [], f"leg {index} needs from and to teams"
        if src == dst:
            return [], f"leg {index} is {src} to itself - same team"
        for pick in leg.get("picks", []) or []:
            if not isinstance(pick, dict):
                continue
            pick_key_error = _unknown_key_error(
                f"leg {index} pick", pick,
                {"year", "round", "swap", "protection"})
            if pick_key_error:
                return [], pick_key_error
            rnd = pick.get("round", 1)
            if rnd not in (1, 2):
                return [], (f"leg {index} pick round must be 1 or 2, "
                            f"got {rnd!r}")
        moves.append({"from": src, "to": dst,
                      "players": _leg_players(leg),
                      "picks": _leg_picks(leg)})
    if not any(m["players"] for m in moves) and not any(m["picks"] for m in moves):
        return [], "no players or picks in the legs"
    return moves, None


def _snt_match_rank(want: str, candidate: str) -> int | None:
    needle = str(want or "").strip().lower()
    cand = str(candidate or "").strip().lower()
    if not needle or not cand:
        return None
    if needle == cand:
        return 0
    if needle in cand or cand in needle:
        return 1
    if _dl.SequenceMatcher(None, needle, cand).ratio() < 0.8:
        return None
    if _first_name_compatible(_first_token(needle), _first_token(cand)):
        return 2
    return None


def _snt_best_matches(want: str, rows: list[tuple[Any, str]]
                      ) -> list[tuple[Any, str]]:
    best_rank = 99
    best: list[tuple[Any, str]] = []
    for payload, candidate in rows:
        rank = _snt_match_rank(want, candidate)
        if rank is None:
            continue
        if rank < best_rank:
            best_rank = rank
            best = []
        if rank == best_rank:
            best.append((payload, candidate))
    return best


def _snt_names_match(want: str, candidate: str) -> bool:
    return _snt_match_rank(want, candidate) is not None


def _same_player_name(left: str, right: str) -> bool:
    return str(left or "").strip().lower() == str(right or "").strip().lower()


def _exact_roster_identity_rows(player: str, con: Any, season: str
                                ) -> list[dict[str, Any]]:
    rows = _salary_sheet_rows(con, season) or []
    exact: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for candidate in rows:
        name = str(candidate[0])
        if not _same_player_name(name, player):
            continue
        team = canonical_team_abbr(_stale_candidate_team(candidate, con))
        key = (name.lower(), team)
        if key in seen:
            continue
        seen.add(key)
        exact.append({"player": name, "team": team})
    return exact


def _snt_in_moves(snt: dict[str, Any], moves: list[dict[str, Any]]) -> bool:
    return any(_snt_names_match(snt["player"], player)
               for move in moves for player in move["players"])


def _resolve_snt_identity(
        snt: dict[str, Any], moves: list[dict[str, Any]],
        side: dict[str, dict[str, Any]], con: Any, season: str
        ) -> tuple[dict[str, Any] | None, str | None]:
    player = snt["player"]
    leg_rows = [(move, raw) for move in moves for raw in move["players"]]
    roster_rows = [(team, str(row["player"])) for team, team_side in side.items()
                   for row in team_side["out_rows"]]
    leg_matches = _snt_best_matches(player, leg_rows)
    roster_matches = _snt_best_matches(player, roster_rows)
    if not leg_matches or not roster_matches:
        return None, (f"sign_and_trade player {player} does not resolve to "
                      "an outgoing player in the legs")
    exact_rows = _exact_roster_identity_rows(player, con, season)
    if len(exact_rows) > 1:
        teams = ", ".join(sorted(row["team"] for row in exact_rows))
        return None, (f"sign_and_trade player {player} is ambiguous across "
                      f"exact roster rows on {teams}")
    names = {name.lower() for _team, name in roster_matches}
    teams = {canonical_team_abbr(team) for team, _name in roster_matches}
    if (len(leg_matches) != 1 or len(roster_matches) != 1
            or len(names) != 1 or len(teams) != 1):
        return None, (f"sign_and_trade player {player} is ambiguous across "
                      "outgoing players; use the full player name")
    move, _raw = leg_matches[0]
    team, name = roster_matches[0]
    team_code = canonical_team_abbr(team)
    if exact_rows:
        exact = exact_rows[0]
        if (not _same_player_name(exact["player"], name)
                or exact["team"] != team_code):
            return None, (
                f"sign_and_trade player {player} exactly matches "
                f"{exact['player']} on {exact['team']}, not resolved "
                f"outgoing player {name} on {team_code}; refusing to "
                "evaluate a similarly named player")
    if canonical_team_abbr(move["from"]) != team_code:
        return None, (f"sign_and_trade player {player} could not be "
                      "reconciled with the outgoing leg")
    salary_row = next((row for row in side[team_code]["out_rows"]
                       if str(row["player"]).lower() == name.lower()), None)
    if salary_row is None:
        return None, (f"sign_and_trade player {player} could not be "
                      "reconciled with the outgoing roster row")
    return {"player": name, "sender": team_code,
            "receiver": canonical_team_abbr(move["to"]),
            "prior_salary": int(salary_row["salary"] or 0)}, None


def _resolve_legality_season(con: Any, season: str | None,
                             evaluation_day: date | None = None) -> str:
    resolved = str(season or "").strip()
    if resolved:
        return resolved
    if evaluation_day is not None:
        start = evaluation_day.year if evaluation_day.month >= 7 else evaluation_day.year - 1
        return f"{start}-{(start + 1) % 100:02d}"
    return (_pkg()._salary_vintage(con)[0]
            or _pkg().current_season()
            or _pkg().resolve_season(None))


def _incoming_player_row(team: str, player: str, con: Any, season: str,
                         snt: dict[str, Any] | None,
                         player_terms: dict[str, dict[str, Any]] | None = None
                         ) -> tuple[dict[str, Any] | None, str | None]:
    hit = _locate_player_team(player, con, season)
    if hit is None:
        return None, f"cannot resolve incoming player {player} to {team}"
    cname, _cteam, csal = hit
    if snt and _same_player_name(cname, snt["player"]) and snt["new_salary"]:
        salary = snt["new_salary"]
    else:
        salary = int(csal or 0)
    base_salary = salary
    term = (player_terms or {}).get(_player_key(player), {})
    kicker = int(term.get("trade_kicker_amount") or 0)
    if kicker and not (snt and _same_player_name(cname, snt["player"])):
        salary += kicker
    row = {"player": cname, "salary": salary}
    if kicker and salary != base_salary:
        row["base_salary"] = base_salary
        row["trade_kicker_amount"] = kicker
    return row, None


def _incoming_rows(team: str, moves: list[dict[str, Any]], con: Any,
                   season: str, snt: dict[str, Any] | None,
                   player_terms: dict[str, dict[str, Any]] | None = None
                   ) -> tuple[list[dict[str, Any]], list[str], int, str | None]:
    rows: list[dict[str, Any]] = []
    names: list[str] = []
    total = 0
    team_code = canonical_team_abbr(team)
    for move in moves:
        if canonical_team_abbr(move["to"]) != team_code:
            continue
        for player in move["players"]:
            row, err = _incoming_player_row(
                team, player, con, season, snt, player_terms)
            if err or row is None:
                return [], [], 0, err or "incoming player resolution failed"
            rows.append(row)
            names.append(row["player"])
            total += row["salary"]
    return rows, names, total, None


def _team_side(team: str, moves: list[dict[str, Any]], con: Any,
               season: str, snt: dict[str, Any] | None,
               player_terms: dict[str, dict[str, Any]] | None = None
               ) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    team_code = canonical_team_abbr(team)
    plist = ",".join(player for move in moves
                     if canonical_team_abbr(move["from"]) == team_code
                     for player in move["players"])
    try:
        out_rows, out_unk = _match_trade_player_rows(
            team_code, plist, con, season)
    except SalaryColumnError as exc:
        return None, _trade_error(str(exc), exc.reason)
    if out_unk:
        return None, _trade_error(
            f"{team_code}: unknown outgoing players {'; '.join(out_unk)}")
    out_names = [row["player"] for row in out_rows]
    out_total = sum(int(row["salary"] or 0) for row in out_rows)
    try:
        pay_before, _payroll_rows, _dead_rows = _payroll(team_code, con, season)
    except SalaryColumnError as exc:
        return None, _trade_error(str(exc), exc.reason)
    in_rows, in_names, in_total, err = _incoming_rows(
        team_code, moves, con, season, snt, player_terms)
    if err:
        return None, _trade_error(err)
    return {"out_names": out_names, "out_total": out_total,
            "out_rows": out_rows,
            "in_names": in_names, "in_rows": in_rows,
            "in_total": in_total, "pay_before": pay_before}, None


def _load_team_sides(teams: list[str], moves: list[dict[str, Any]], con: Any,
                     season: str, snt: dict[str, Any] | None,
                     player_terms: dict[str, dict[str, Any]] | None = None
                     ) -> tuple[dict[str, dict[str, Any]] | None,
                                dict[str, Any] | None]:
    side: dict[str, dict[str, Any]] = {}
    for team in teams:
        row, err = _team_side(team, moves, con, season, snt, player_terms)
        if err or row is None:
            return None, err or _trade_error("could not build team side")
        side[team] = row
    return side, None


def _load_trade_state(con: Any, moves: list[dict[str, Any]], season: str | None,
                      snt: dict[str, Any] | None,
                      tpe_rows: list[dict[str, Any]],
                      evaluation_day: date | None = None,
                      player_terms: dict[str, dict[str, Any]] | None = None
                      ) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    resolved_season = _resolve_legality_season(con, season, evaluation_day)
    guard_error = _trade_guard_vintage_error(con, resolved_season)
    if guard_error:
        return None, _trade_error(guard_error)
    cap_resolution = resolve_cap_lines(con, resolved_season)
    if not cap_resolution["ok"]:
        return None, _trade_error(cap_resolution["error"], "cap_lines_unavailable")
    teams = sorted({canonical_team_abbr(move["from"]) for move in moves} |
                   {canonical_team_abbr(move["to"]) for move in moves})
    side, side_error = _load_team_sides(
        teams, moves, con, resolved_season, None, player_terms)
    if side_error or side is None:
        return None, side_error or _trade_error("could not build team side")
    season_start = _salary_season_start(resolved_season)
    if tpe_rows and season_start is None:
        return None, _trade_error("season must be YYYY-YY when tpe is used")
    pick_held = None
    pick_vintage = None
    if season_start:
        pick_held, pick_vintage = _pick_inventory(con, season_start)
    canonical_snt = snt
    snt_receiver = None
    snt_salary_prior = 0
    if snt:
        identity, identity_error = _resolve_snt_identity(
            snt, moves, side, con, resolved_season)
        if identity_error or identity is None:
            return None, _trade_error(
                identity_error or "sign_and_trade player resolution failed")
        canonical_snt = {**snt, "player": identity["player"]}
        snt_receiver = identity["receiver"]
        snt_salary_prior = identity["prior_salary"]
        side, side_error = _load_team_sides(
            teams, moves, con, resolved_season, canonical_snt, player_terms)
        if side_error or side is None:
            return None, side_error or _trade_error("could not build team side")
    return {"season": resolved_season, "teams": teams, "side": side,
            "salary_date": _salary_date(con),
            "source": _payroll_source(con),
            "season_start": season_start, "pick_held": pick_held,
            "pick_vintage": pick_vintage,
            "snt": canonical_snt, "snt_receiver": snt_receiver,
            "snt_salary_prior": snt_salary_prior,
            "cap_lines": cap_resolution["lines"],
            "cap_lines_source": cap_resolution["source"],
            "cap_lines_projected": cap_resolution["projected"]}, None


def _snt_matching_amount(player: str, prior_salary: int,
                         side: dict[str, Any], snt: dict[str, Any],
                         lines: dict[str, Any]) -> tuple[int, str | None]:
    if not _same_player_name(player, snt["player"]):
        return prior_salary, None
    new_salary = int(snt["new_salary"])
    if prior_salary <= 0:
        return new_salary, None
    bird_type_raise = new_salary * 5 > prior_salary * 6
    payroll_at_signing = side["pay_before"] - prior_salary + new_salary
    if not bird_type_raise or payroll_at_signing <= lines["cap"]:
        return new_salary, None
    amount = max(prior_salary, new_salary // 2)
    note = (f"{snt['player']} counts at ${amount:,} outgoing "
            "under base-year compensation")
    return amount, note


def _effective_outgoing_rows(side: dict[str, Any],
                             snt: dict[str, Any] | None,
                             lines: dict[str, Any]
                             ) -> tuple[list[dict[str, Any]], str | None]:
    note = None
    rows: list[dict[str, Any]] = []
    for row in side.get("out_rows") or []:
        salary = int(row.get("salary") or 0)
        amount = salary
        row_note = None
        if snt:
            amount, row_note = _snt_matching_amount(
                str(row.get("player") or ""), salary, side, snt, lines)
        rows.append({**row, "matching_salary": amount})
        note = row_note or note
    return rows, note


def _byc_adjustment(side: dict[str, Any], snt: dict[str, Any] | None,
                    snt_salary_prior: int,
                    lines: dict[str, Any]) -> tuple[int, str | None]:
    out_total = side["out_total"]
    rows, note = _effective_outgoing_rows(side, snt, lines)
    if rows:
        return sum(int(row["matching_salary"] or 0) for row in rows), note
    if not snt or not snt["new_salary"]:
        return out_total, None
    if not any(_same_player_name(player, snt["player"])
               for player in side["out_names"]):
        return out_total, None
    amount, note = _snt_matching_amount(
        snt["player"], snt_salary_prior, side, snt, lines)
    return out_total - snt_salary_prior + amount, note


def _tpe_usage(team_tpes: list[dict[str, Any]],
               over_apron1: bool) -> dict[str, Any]:
    active = [item for item in team_tpes
              if item["status"] in ("current_year", "prior_year")]
    inactive = [item for item in team_tpes
                if item["status"] not in ("current_year", "prior_year")]
    cushion = 0 if over_apron1 else _TPE_CUSHION
    return {"active": active, "inactive": inactive,
            "used": sum(item["amount"] for item in active),
            "prior": any(item["status"] == "prior_year" for item in active),
            "snt": any(item["kind"] == "sign_and_trade" for item in active),
            "capacities": [item["amount"] + cushion for item in active]}


def _tpe_election_key(rows: list[dict[str, Any]], payroll_after: int,
                      lines: dict[str, Any]) -> tuple[Any, ...]:
    prior = any(item["status"] == "prior_year" for item in rows)
    snt = any(item["kind"] == "sign_and_trade" for item in rows)
    violation_cost = ((2 if prior and payroll_after > lines["apron1"] else 0)
                      + (1 if snt and payroll_after > lines["apron2"] else 0))
    hard_cap_cost = (2 if prior else 0) + (1 if snt else 0)
    identity = sorted((int(item["amount"]), str(item["kind"]),
                       str(item["status"]), int(item["origin_year"]))
                      for item in rows)
    return (violation_cost, hard_cap_cost, len(rows),
            sum(int(item["amount"]) for item in rows), identity)


def _combo_tpe_fit(incoming_salaries: list[int],
                   base_capacities: list[int], capacities: list[int],
                   combo: tuple[int, ...]) -> bool:
    bins = list(base_capacities) + [capacities[index] for index in combo]
    required = sum(1 << (len(base_capacities) + position)
                   for position in range(len(combo)))
    return _placement_fits(incoming_salaries, bins, required)


def _best_tpe_subset(incoming_salaries: list[int],
                     base_capacities: list[int], capacities: list[int],
                     active_rows: list[dict[str, Any]] | None = None,
                     payroll_after: int = 0,
                     lines: dict[str, Any] | None = None
                     ) -> tuple[int, ...] | None:
    if _placement_fits(incoming_salaries, base_capacities, 0):
        return ()
    if not capacities:
        return None
    best: tuple[int, ...] | None = None
    best_key: tuple[Any, ...] | None = None
    for size in range(1, len(capacities) + 1):
        for combo in combinations(range(len(capacities)), size):
            if not _combo_tpe_fit(
                    incoming_salaries, base_capacities, capacities, combo):
                continue
            if active_rows is None or lines is None:
                key = (len(combo), sum(capacities[index] for index in combo), combo)
            else:
                rows = [active_rows[index] for index in combo]
                key = (*_tpe_election_key(rows, payroll_after, lines), combo)
            if best_key is None or key < best_key:
                best = combo
                best_key = key
    return best


def _elect_tpe_subset(incoming_salaries: list[int], allow: int,
                      capacities: list[int],
                      active_rows: list[dict[str, Any]] | None = None,
                      payroll_after: int = 0,
                      lines: dict[str, Any] | None = None
                      ) -> tuple[int, ...] | None:
    return _best_tpe_subset(incoming_salaries, [allow], capacities,
                            active_rows, payroll_after, lines)


def _inactive_tpe_issue(team: str, item: dict[str, Any]) -> str:
    kind_label = ("sign-and-trade-generated"
                  if item["kind"] == "sign_and_trade" else "ordinary")
    if item["status"] == "expired":
        if item["timing_basis"] == "exact_date":
            ending = (f"its effective expiry date "
                      f"{item['effective_expiry_date']} passed before the "
                      f"{item['as_of_date']} evaluation date")
        else:
            ending = ("season-only expiry is approximate; its season bin "
                      "is expired")
    else:
        ending = "it is not yet available"
    return (f"{team} cannot use the {kind_label} traded player exception "
            f"from {item['origin_season']}; {ending}")


def _inactive_tpe_issues(team: str,
                         inactive_tpes: list[dict[str, Any]]) -> list[str]:
    return [_inactive_tpe_issue(team, item) for item in inactive_tpes]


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


def _outgoing_standard_capacities(rows: list[dict[str, Any]],
                                  cushion: int) -> list[int]:
    return [int(row.get("matching_salary") or 0) + cushion
            for row in rows
            if int(row.get("matching_salary") or 0) > 0]


def _separate_standard_fit(incoming_salaries: list[int],
                           rows: list[dict[str, Any]], cushion: int,
                           tpe_capacities: list[int] | None = None) -> bool:
    capacities = (_outgoing_standard_capacities(rows, cushion)
                  + list(tpe_capacities or []))
    return bool(capacities) and _placement_fits(
        incoming_salaries, capacities, 0)


def _aggregation_used(incoming: int, incoming_salaries: list[int],
                      rows: list[dict[str, Any]],
                      outgoing_count: int, cushion: int,
                      expanded_matching: bool, transition_tpe: bool,
                      cap_room_used: bool,
                      tpe_capacities: list[int] | None = None) -> bool:
    if (incoming <= 0 or outgoing_count <= 1 or expanded_matching
            or transition_tpe or cap_room_used):
        return False
    if not rows:
        return outgoing_count > 1
    return not _separate_standard_fit(
        incoming_salaries, rows, cushion, tpe_capacities)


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


def _snt_receiver_apron(season: str) -> str:
    return "first apron"


def _evaluate_team(team: str, side: dict[str, Any],
                   moves: list[dict[str, Any]],
                   cash_moves: list[dict[str, Any]],
                   team_tpes: list[dict[str, Any]],
                   snt_receiver: str | None,
                   snt: dict[str, Any] | None,
                   snt_salary_prior: int,
                   season_start: int | None,
                   lines: dict[str, Any],
                   season: str = "2026-27",
                   evaluation_day: date | None = None,
                   cash_ledger: dict[str, dict[str, int]] | None = None
                   ) -> tuple[dict[str, Any], list[str]]:
    team = canonical_team_abbr(team)
    effective_out_rows, byc_note = _effective_outgoing_rows(side, snt, lines)
    if effective_out_rows:
        out_eff = sum(int(row["matching_salary"] or 0)
                      for row in effective_out_rows)
    else:
        out_eff, byc_note = _byc_adjustment(
            side, snt, snt_salary_prior, lines)
    pay_after = side["pay_before"] - side["out_total"] + side["in_total"]
    state_after = _apron_state(pay_after, lines)
    state_before = _apron_state(side["pay_before"], lines)
    room_before = max(0, lines["cap"] - side["pay_before"])
    transition = _transition_matching_state(
        season, evaluation_day, side["in_total"], out_eff,
        bool(state_after["over_apron1"]))
    apron_match_percent = int(transition["apron_match_percent"])
    allow, rule = _allowed_incoming(
        out_eff, bool(state_after["over_apron1"]), room_before,
        season=season, lines=lines, apron_match_percent=apron_match_percent)
    usage = _tpe_usage(team_tpes, bool(state_after["over_apron1"]))
    incoming_salaries = [row["salary"] for row in side["in_rows"]]
    cushion = 0 if state_after["over_apron1"] else _TPE_CUSHION
    transition_applicable = bool(transition["applicable"])
    cap_room_used = (room_before > 0 and side["in_total"] > 0
                     and side["in_total"] <= out_eff + room_before + cushion)
    player_capacities = _outgoing_standard_capacities(
        effective_out_rows, cushion)
    separate_elected = None
    if not transition_applicable and not cap_room_used:
        separate_elected = _best_tpe_subset(
            incoming_salaries, player_capacities, usage["capacities"],
            usage["active"], pay_after, lines)
    nonaggregated_assignment = separate_elected is not None
    if nonaggregated_assignment:
        elected = separate_elected
    else:
        elected = _elect_tpe_subset(
            incoming_salaries, allow, usage["capacities"],
            usage["active"], pay_after, lines)
    elected_active = [usage["active"][index] for index in elected] if elected else []
    usage["used"] = sum(item["amount"] for item in elected_active)
    usage["prior"] = any(item["status"] == "prior_year" for item in elected_active)
    usage["snt"] = any(item["kind"] == "sign_and_trade" for item in elected_active)
    elected_capacities = ([usage["capacities"][index] for index in elected]
                          if elected else [])
    if elected is None and usage["capacities"]:
        elected_capacities = usage["capacities"]
    required_tpe_bins = sum(1 << (index + 1)
                            for index in range(len(elected_capacities)))
    if nonaggregated_assignment:
        fit_capacities = player_capacities + elected_capacities
        required_fit_bins = sum(
            1 << (len(player_capacities) + index)
            for index in range(len(elected_capacities)))
    else:
        fit_capacities = [allow] + elected_capacities
        required_fit_bins = required_tpe_bins
    salary_fit = (elected is not None) and _placement_fits(
        incoming_salaries, fit_capacities, required_fit_bins)
    cash_out, cash_in, picks_out, picks_in = _side_movement(
        team, moves, cash_moves)
    is_snt_receiver = team == canonical_team_abbr(snt_receiver)
    if nonaggregated_assignment:
        expanded_matching = False
    else:
        expanded_matching = _expanded_matching_use(
            incoming_salaries, side["in_total"], out_eff, room_before,
            elected_capacities, required_tpe_bins, cushion)
    if transition_applicable:
        expanded_matching = False
    aggregates = _aggregation_used(
        side["in_total"], incoming_salaries, effective_out_rows,
        len(side["out_names"]), cushion, expanded_matching,
        transition_applicable, cap_room_used, usage["capacities"])
    tpe_in_structure = (bool(elected_active)
                        or (elected is None and bool(usage["capacities"])))
    election = _matching_election(
        side["in_total"], out_eff, room_before, cushion,
        len(side["out_names"]), expanded_matching,
        tpe_in_structure, transition_applicable,
        aggregation_used=aggregates)
    rule = _operative_match_rule(rule, election)
    hard_cap = _hard_cap_consequences(
        team, pay_after, aggregates=aggregates, cash_out=cash_out,
        prior_tpe=usage["prior"], snt_tpe=usage["snt"],
        is_snt_receiver=is_snt_receiver,
        snt_receiver_apron=_snt_receiver_apron(season),
        expanded_matching=expanded_matching,
        lines=lines)
    tpe_creation = None
    if (len(side["out_names"]) == 1
            and out_eff > side["in_total"]
            and side["pay_before"] > lines["cap"]
            and pay_after > lines["cap"]
            and not state_after["over_apron1"]):
        amount = out_eff - side["in_total"]
        tpe_creation = {
            "amount": amount,
            "expiry": "one year from the trade execution date",
            "condition": ("would generate only if this construction is executed as a "
                          "non-simultaneous trade; a simultaneous execution forfeits the exception"),
            "copy": (f"If executed as a non-simultaneous trade, this construction would generate "
                     f"a ${amount / 1_000_000:.1f}M trade exception expiring one year from the "
                     f"execution date. Executed simultaneously, it generates nothing."),
        }

    issues = _inactive_tpe_issues(team, usage["inactive"])
    limit = _trade_cash_limit(season_start)
    ledger = (cash_ledger or {}).get(team, {"sent": 0, "received": 0})
    prior_cash_out = int(ledger.get("sent") or 0)
    prior_cash_in = int(ledger.get("received") or 0)
    cash_out_season = prior_cash_out + cash_out
    cash_in_season = prior_cash_in + cash_in
    if limit is not None and cash_out_season > limit:
        issues.append(
            f"{team} sends ${cash_out_season:,} cash in one league year "
            f"(${cash_out:,} in this trade plus ${prior_cash_out:,} previously "
            f"declared), above the ${limit:,} trade cash limit")
    if limit is not None and cash_in_season > limit:
        issues.append(
            f"{team} receives ${cash_in_season:,} cash in one league year "
            f"(${cash_in:,} in this trade plus ${prior_cash_in:,} previously "
            f"declared), above the ${limit:,} trade cash limit")
    if state_after["over_apron2"]:
        issues.extend(_apron2_issues(team, aggregates, cash_out,
                                     picks_out, season_start))
    issues.extend(hard_cap["issues"])
    issues.extend(_matching_issue(team, salary_fit, usage["active"],
                                  side["in_total"], allow, rule))
    issues.extend(_future_pick_issues(team, picks_out, season_start))
    row = {
        "team": team,
        "payroll_before": side["pay_before"],
        "payroll_after": pay_after,
        "outgoing": side["out_total"],
        "outgoing_matching": out_eff,
        "incoming": side["in_total"],
        "players_out": side["out_names"],
        "players_in": side["in_names"],
        "outgoing_player_rows": side.get("out_rows", []),
        "incoming_player_rows": side.get("in_rows", []),
        "picks_out": picks_out,
        "picks_in": picks_in,
        "cash_out": cash_out, "cash_in": cash_in,
        "cash_out_season": cash_out_season,
        "cash_in_season": cash_in_season,
        "cash_limit": limit,
        "prior_cash_out_declared": prior_cash_out,
        "prior_cash_in_declared": prior_cash_in,
        "tpe_used": usage["used"],
        "tpe_creation": tpe_creation,
        "tpe_details": [_public_tpe(item, bool(state_after["over_apron1"]))
                        for item in team_tpes],
        "allowed_incoming": allow, "match_rule": rule,
        "matching_ok": salary_fit,
        "aggregates": aggregates,
        "hard_cap": hard_cap["hard_cap"],
        "hard_cap_causes": hard_cap["causes"],
        "hard_cap_violations": hard_cap["violations"],
        **election,
        "over_apron1": state_after["over_apron1"],
        "over_apron2": state_after["over_apron2"],
        "room_apron2": state_after["room_apron2"],
        "over_apron1_before": state_before["over_apron1"],
        "over_apron2_before": state_before["over_apron2"],
        **({"byc_note": byc_note} if byc_note else {}),
    }
    return row, issues


def _term_move(term: dict[str, Any], moves: list[dict[str, Any]]
               ) -> dict[str, Any] | None:
    key = _player_key(term["player"])
    for move in moves:
        if any(_player_key(player) == key for player in move["players"]):
            return move
    return None


def _player_timing_issues(terms: dict[str, dict[str, Any]],
                          moves: list[dict[str, Any]],
                          team_rows: dict[str, Any],
                          evaluation_day: date | None,
                          trade_deadline: date | None = None) -> list[str]:
    if evaluation_day is None:
        return []
    issues: list[str] = []
    for term in terms.values():
        player = term["player"]
        move = _term_move(term, moves)
        if move is None:
            continue
        if term["signed_as_free_agent"] and term["signed_date"]:
            signed = term["signed_date"]
            three_months = _add_months(signed, 3)
            league_start = _league_year_start(signed)
            stricter = (term.get("signed_with_prior_team") is False
                        or term.get("raise_over_20_percent") is True)
            threshold = (date(league_start + 1, 1, 15) if stricter
                         else date(league_start, 12, 15))
            eligible = max(three_months, threshold)
            variant = ("January 15 (new-team signing or raise over 20 "
                       "percent)" if stricter else "December 15")
            if evaluation_day < eligible:
                issues.append(
                    f"{player} cannot be traded before {eligible.isoformat()} "
                    f"(the later of three months after signing and {variant}; "
                    "2023 CBA Art. VII sec. 8(d)(ii))")
        if term["acquired_via_exception"] and term["acquired_date"]:
            eligible = _add_months(term["acquired_date"], 2)
            sender = canonical_team_abbr(move["from"])
            row = team_rows.get(sender, {})
            multiple_outgoing = len(row.get("players_out") or []) > 1
            aggregation_in_use = multiple_outgoing and bool(
                row.get("aggregates") or row.get("expanded_required"))
            deadline_proviso = bool(
                trade_deadline and evaluation_day == trade_deadline)
            if aggregation_in_use and evaluation_day < eligible and not deadline_proviso:
                issues.append(
                    f"{player} cannot be aggregated before the two-month "
                    f"anniversary {eligible.isoformat()} of acquisition by "
                    "exception (2023 CBA Art. VII sec. 6(j)(4)(i))")
    return issues


def _snt_result(snt: dict[str, Any] | None,
                receiver: str | None,
                season: str = "2026-27") -> tuple[list[str], dict[str, Any] | None]:
    if not snt:
        return [], None
    issues: list[str] = []
    if snt["years"] < 3:
        issues.append("sign-and-trade contracts must run at least 3 seasons")
    if snt["years"] > 4:
        issues.append("sign-and-trade contracts cannot exceed 4 seasons")
    unvalidated_note = (f"{_SNT_GUARANTEE_DISCLOSURE}; prior-team and "
                        "preseason eligibility not modeled; "
                        f"{_SNT_BYC_DISCLOSURE}")
    if receiver:
        note = (f"{snt['player']} to {receiver}; {receiver} is "
                f"hard-capped at the {_snt_receiver_apron(season)}; "
                f"{unvalidated_note}")
    else:
        note = (f"{snt['player']} is not moving teams; "
                f"{unvalidated_note}")
    return issues, {"rule": "sign-and-trade", "checked": True, "note": note}


def _owned_after_trade(team: str, moves: list[dict[str, Any]],
                       pick_held: dict[str, set[int]],
                       season_start: int) -> set[int]:
    team_code = canonical_team_abbr(team)
    owned: set[int] = set()
    for held_team, years in pick_held.items():
        if canonical_team_abbr(held_team) == team_code:
            owned.update(years)
    outgoing: set[int] = set()
    incoming: set[int] = set()
    for move in moves:
        move_from = canonical_team_abbr(move["from"])
        move_to = canonical_team_abbr(move["to"])
        for pick in move["picks"]:
            if (pick["round"] != 1 or pick["swap"]
                    or not _in_stepien_window(pick["year"], season_start)):
                continue
            if move_from == team_code:
                outgoing.add(pick["year"])
            if move_to == team_code:
                incoming.add(pick["year"])
    return (owned - outgoing) | incoming


def _pick_inventory_check(pick_held: dict[str, set[int]] | None
                          ) -> dict[str, Any]:
    if pick_held is None:
        return {"rule": "pick ownership", "checked": False,
                "note": "duplicate declarations checked; silver_future_picks "
                        "not seeded - ownership not verified; "
                        f"{_PICK_OWNERSHIP_LIMITATIONS}"}
    return {"rule": "pick ownership", "checked": True,
            "note": "outgoing first-round ownership and duplicate "
                    "declarations checked at year grain against "
                    f"silver_future_picks; {_PICK_OWNERSHIP_LIMITATIONS}"}


def _stepien_result(teams: list[str], moves: list[dict[str, Any]],
                    pick_held: dict[str, set[int]] | None,
                    season_start: int | None
                    ) -> tuple[list[str], dict[str, Any]]:
    if pick_held is None or not season_start:
        return [], {"rule": "Stepien consecutive firsts + 7-year limit",
                    "checked": False,
                    "note": "silver_future_picks not seeded - pick "
                            "ownership not verified"}
    issues: list[str] = []
    for team in teams:
        team_code = canonical_team_abbr(team)
        owned_after = _owned_after_trade(
            team_code, moves, pick_held, season_start)
        owned_before = set(pick_held.get(team_code, set()))
        if owned_after == owned_before:
            continue
        issues.extend(_stepien_issues(team_code, owned_after, season_start))
    return issues, {"rule": "Stepien consecutive firsts + 7-year limit",
                    "checked": True,
                    "note": "verified against silver_future_picks; "
                            "evaluated only for teams whose first-round "
                            "inventory the trade changes"}


def _build_checks(team_rows: dict[str, Any],
                  snt_check: dict[str, Any] | None,
                  pick_check: dict[str, Any],
                  stepien_check: dict[str, Any],
                  legacy_tpes: bool) -> list[dict[str, Any]]:
    checks: list[dict[str, Any]] = []
    if snt_check:
        checks.append(snt_check)
    checks.append(pick_check)
    checks.append(stepien_check)
    checks.insert(0, {"rule": "salary matching",
                      "checked": True,
                      "note": "; ".join(
                          f"{team} {team_rows[team]['match_rule']}"
                          for team in sorted(team_rows))})
    checks.insert(1, {"rule": "apron aggregation bans",
                      "checked": True,
                      "note": "no aggregation above the second apron; "
                              "aggregation hard-caps at the second apron"})
    checks.append({"rule": "cash in trade",
                   "checked": True,
                   "note": "positive trade-party cash validated; apron2 ban "
                           "+ second-apron hard-cap trigger checked; annual "
                           "cash limit checked seasonally for both directions "
                           "against declared prior ledger rows; omitted prior "
                           "ledger rows are treated as zero and remain a "
                           "caller-declared input limitation"})
    tpe_note = ("kind, origin timing, amount capacity and non-combination "
                "checked for declared uses; exact expiry deadlines remain "
                "usable through their date, roll forward from weekends and "
                "federal holidays, and are compared with the evaluation "
                "date, while season-only expiry uses conservative "
                "approximate legacy season bins")
    if legacy_tpes:
        tpe_note += ("; untyped rows default missing kind/origin fields "
                     "to ordinary/current-season values")
    checks.append({"rule": "traded player exceptions",
                   "checked": True, "note": tpe_note})
    checks.append({"rule": "no-trade clauses, rosters minimums, prior TPE inventory",
                   "checked": False, "note": "not modeled"})
    checks.append({"rule": "trade kickers and recently-signed timing",
                   "checked": True,
                   "note": "declared player_trade_terms only: receiving-team "
                           "incoming salary includes declared trade_kicker_amount; "
                           "Art. VII sec. 8(d)(ii) signing timing and sec. "
                           "6(j)(4)(i) two-month aggregation timing checked "
                           "from caller-declared dates; Jan. 15 "
                           "prior-team/raise timing applies when declared and "
                           "the aggregation trade-deadline proviso applies "
                           "when trade_deadline_date is declared"})
    return checks


@tool(description='Trade legality verdict across 2+ teams. "legs" is a JSON array:\n'
    '[{"from":"BOS","to":"DEN","players":"Jayson Tatum, Sam Hauser",'
    '"picks":[{"year":2028,"round":1,"protection":"top-4"},{"year":2030,"round":1,"swap":true}]}].\n'
    'Optional JSON inputs: "sign_and_trade"={"player":"...","new_salary":15000000,'
    '"years":3} (positive salary, 3-4 seasons); "cash"=[{"from":"BOS","to":"DEN",'
    '"amount":1000000}] for positive integer cash between parties; "tpe"=[{"team","amount",'
    '"kind":"ordinary|sign_and_trade","origin_season":"YYYY-YY",'
    '"origin_date":"YYYY-MM-DD","expiry_date":"YYYY-MM-DD"}] as declared uses, '
    'not inventory; "player_trade_terms"=[{"player":"exact leg player",'
    '"trade_kicker_amount":3000000,"signed_as_free_agent":true,'
    '"signed_date":"YYYY-MM-DD","signed_with_prior_team":false,'
    '"raise_over_20_percent":true,"acquired_via_exception":true,'
    '"acquired_date":"YYYY-MM-DD"}]; "cash_ledger"=[{"team":"BOS","sent":0,'
    '"received":0}] for prior same-league-year cash. Omit unused keys; present '
    'keys and nested object keys must be non-null and correctly spelled. '
    'Amounts and origin_year are strict JSON integers. "evaluation_date" is '
    'YYYY-MM-DD and defaults to the league date in America/New_York. '
    '"trade_deadline_date" declares the season trade deadline (YYYY-MM-DD); '
    'when evaluation lands on it, the two-month aggregation restriction is '
    'waived per the sec. 6(j)(4) deadline proviso.\n'
    'Declared kickers count in receiving-team incoming salary, not sending-team '
    'outgoing salary. Signing and aggregation timing use only declared dates: '
    'Art. VII sec. 8(d)(ii) and sec. 6(j)(4)(i); the stricter Jan. 15 '
    'prior-team/raise variant applies when declared and the trade-deadline '
    'proviso applies when trade_deadline_date is declared. '
    'Cash caps apply seasonally to each direction at 5.15% of the Salary Cap, '
    'rounded to $1,000; omitted prior ledger rows are treated as zero.\n'
    'TPE rows accept exact dates or conservative legacy season bins. Exact '
    'deadlines remain valid through their date; weekend and federal-holiday '
    'deadlines roll forward. Active capacity is amount plus $250k, reduced to '
    '$0 over the first apron; TPEs cannot combine with salary or each other '
    'for one acquisition. Picks are duplicate-checked and validated at year '
    'grain when silver_future_picks is seeded; protection/swap reconciliation '
    'and pooled/conditional picks are not modeled.\n'
    'Checks salary matching, apron aggregation and hard caps, TPE restrictions, '
    'cash bans, sign-and-trade terms/BYC, frozen second-apron picks, and '
    'Stepien rules. Reach for this beyond a simple two-team player swap; '
    'get_trade_check is enough there. Payroll and apron values are salary-ledger '
    'proxies, so apron conclusions are screening estimates near either apron. '
    'Matching rows infer the least-restrictive simultaneous structure; actual '
    'trade-call exception elections, prior hard-cap history, no-trade clauses, '
    'poison-pill contracts, minimum-salary exceptions, and exact free-agent '
    'team-salary state are not modeled.')
def get_trade_legality(legs: str = "", sign_and_trade: str = "",
                       cash: str = "", tpe: str = "",
                       player_trade_terms: str = "", cash_ledger: str = "",
                       season: str | None = None,
                       evaluation_date: str = "",
                       trade_deadline_date: str = "") -> dict[str, Any]:
    values, err = _parse_trade_args(
        legs, cash, tpe, sign_and_trade, player_trade_terms, cash_ledger)
    if err:
        return _trade_error(err)
    (legs_value, cash_value, tpe_value, snt_value,
     player_terms_value, cash_ledger_value) = values
    moves, err = _parse_moves(legs_value)
    if err:
        return _trade_error(err)
    player_error = _player_duplicate_error(moves)
    if player_error:
        return _trade_error(player_error)
    pick_error = _pick_duplicate_error(moves)
    if pick_error:
        return _trade_error(pick_error)

    parties = {canonical_team_abbr(move["from"]) for move in moves} | {
        canonical_team_abbr(move["to"]) for move in moves}
    cash_moves, cash_err = _parse_cash(cash_value, parties)
    if cash_err:
        return _trade_error(cash_err)
    player_terms, terms_err = _parse_player_trade_terms(player_terms_value)
    if terms_err:
        return _trade_error(terms_err)
    terms_validation = _validate_player_trade_terms(player_terms, moves)
    if terms_validation:
        return _trade_error(terms_validation)
    cash_ledgers, ledger_err = _parse_cash_ledger(cash_ledger_value, parties)
    if ledger_err:
        return _trade_error(ledger_err)
    tpe_rows, tpe_err = _parse_tpe(tpe_value)
    if tpe_err:
        return _trade_error(tpe_err)
    snt_input = snt_value if str(sign_and_trade or "").strip() else None
    snt, snt_err = _parse_snt(snt_input)
    if snt_err:
        return _trade_error(snt_err)
    if snt and not _snt_in_moves(snt, moves):
        return _trade_error(
            f"sign_and_trade player {snt['player']} is not in any leg")
    evaluation_day, evaluation_err = _parse_evaluation_date(evaluation_date)
    if evaluation_err:
        return _trade_error(evaluation_err)
    trade_deadline = None
    if trade_deadline_date.strip():
        trade_deadline = _iso_date(trade_deadline_date.strip())
        if trade_deadline is None:
            return _trade_error("trade_deadline_date must be YYYY-MM-DD")

    with _owned_connection(None, read_only=True) as con:
        state, load_error = _load_trade_state(
            con, moves, season, snt, tpe_rows, evaluation_day, player_terms)
        if load_error or state is None:
            return load_error or _trade_error("could not load trade state")
        state["trade_deadline"] = trade_deadline

    pick_error = _pick_ownership_error(
        moves, state["pick_held"], state["season_start"])
    if pick_error:
        return _trade_error(pick_error)

    tpe_by_team = (_seasonize_tpes(tpe_rows, state["season_start"],
                                   evaluation_day)
                   if tpe_rows else {})
    legacy_tpes = any(item["legacy_defaults"]
                      for rows in tpe_by_team.values() for item in rows)
    issues: list[str] = []
    team_rows: dict[str, Any] = {}
    receiver = state["snt_receiver"]
    canonical_snt = state["snt"]
    for team in state["teams"]:
        try:
            row, team_issues = _evaluate_team(
                team, state["side"][team], moves, cash_moves,
                tpe_by_team.get(team, []), receiver, canonical_snt,
                state["snt_salary_prior"], state["season_start"],
                state["cap_lines"], state["season"], evaluation_day,
                cash_ledger=cash_ledgers)
        except _PlacementSearchError as exc:
            return _trade_error(str(exc), "salary_assignment_search_exhausted")
        team_rows[team] = row
        issues.extend(team_issues)

    issues.extend(_player_timing_issues(
        player_terms, moves, team_rows, evaluation_day,
        trade_deadline=state.get("trade_deadline")))
    snt_issues, snt_check = _snt_result(
        canonical_snt, receiver, state["season"])
    issues.extend(snt_issues)
    stepien_issues, stepien_check = _stepien_result(
        state["teams"], moves, state["pick_held"], state["season_start"])
    issues.extend(stepien_issues)
    pick_check = _pick_inventory_check(state["pick_held"])
    checks = _build_checks(
        team_rows, snt_check, pick_check, stepien_check, legacy_tpes)

    meta: dict[str, Any] = {
        "source": state["source"], "rules": "v2-2023cba-full",
        "salary_date": state["salary_date"],
        "season": state["season"],
        "cap_lines": state["cap_lines"],
        "cap_lines_source": state["cap_lines_source"],
        "cap_lines_projected": state["cap_lines_projected"],
        "evaluation_date": evaluation_day.isoformat() if evaluation_day else None,
        "transition_tpe_active": _transition_tpe_active(
            state["season"], evaluation_day),
        **_payroll_proxy_meta(),
        "disclaimer": "Estimate only. Covers matching, apron "
        "aggregation, hard caps, typed TPE restrictions, cash "
        "bans, sign-and-trade terms/BYC, year-grain pick "
        "ownership, Stepien and frozen-pick rules. Salary-matching "
        "mechanism use is inferred as the least restrictive structure "
        "available from the supplied players; actual NBA trade-call "
        "exception elections and prior hard-cap history are not modeled. "
        "Skips no-trade clauses, poison-pill, and minimum-salary exceptions; "
        "trade kickers and timing restrictions are limited to declared "
        "player_trade_terms; prior cash ledger totals are caller-declared "
        "when supplied and otherwise treated as zero; "
        f"{_PICK_OWNERSHIP_LIMITATIONS}; sign-and-trade "
        f"{_SNT_GUARANTEE_DISCLOSURE}; prior-team/preseason "
        f"eligibility not modeled; {_SNT_BYC_DISCLOSURE}. "
        "Confirm with a cap specialist."}
    if state["pick_vintage"]:
        meta["pick_vintage_basis"] = state["pick_vintage"]["basis"]
        if state["pick_vintage"]["season"]:
            meta["pick_vintage_season"] = state["pick_vintage"]["season"]
    out = {"tool": "get_trade_legality", "ok": True,
            "rows": [team_rows[team] for team in sorted(team_rows)],
            "legal": not issues,
            "issues": issues,
            "checks": checks,
            "salary_date": state["salary_date"],
            "meta": meta}
    return declare_money(out, ["amount", "salary", "incoming", "outgoing", "allowed_incoming", "capacity", "payroll", "cap_room", "room_apron2"])
