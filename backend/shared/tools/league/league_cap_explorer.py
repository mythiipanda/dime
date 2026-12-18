import copy
import threading
from typing import Any

from ..signing_rules import scaled_exception_rules
from ...contracts import canonical_team_abbr
from ._helpers import _warehouse_tables
from .cap_sheet import cap_sheet_rows, exception_amounts_for_season
from .cba_cap import _warehouse_freshness_key

_CACHE_LOCK = threading.Lock()
_CACHE: dict[tuple[Any, str], dict[str, Any]] = {}


def _teams() -> list[dict[str, Any]]:
    from nba_api.stats.static import teams as static_teams
    return static_teams.get_teams()


def _fa_year_for_season(season: str) -> int | None:
    try:
        return int(str(season)[:4]) + 1
    except (TypeError, ValueError):
        return None


def _free_agent_inventory(con, season: str) -> dict[str, Any]:
    tables = _warehouse_tables(con)
    target_year = _fa_year_for_season(season)
    base = {"fa_year": target_year, "source": "silver_free_agents", "rows_by_team": {},
            "as_of": None, "league_row_count": 0}
    if target_year is None:
        return {**base, "status": "unavailable", "detail": "season must use YYYY-YY before expiring contracts can be selected"}
    if "silver_free_agents" not in tables:
        return {**base, "status": "unavailable", "detail": "silver_free_agents is not in the warehouse"}
    try:
        rows = con.execute(
            "SELECT PLAYER_NAME, TEAM, FA_YEAR, FA_TYPE, PRIOR_SALARY, CAP_HOLD_EST, _fetched_at "
            "FROM silver_free_agents WHERE FA_YEAR = ?", [target_year]).fetchall()
    except Exception as exc:
        return {**base, "status": "unavailable", "detail": str(exc)[:180]}
    grouped: dict[str, list[dict[str, Any]]] = {}
    fetched = []
    for player, team, fa_year, fa_type, prior_salary, cap_hold, as_of in rows:
        abbr = canonical_team_abbr(team)
        item = {"player": str(player or ""), "fa_type": str(fa_type or ""),
                "prior_salary": int(prior_salary) if prior_salary is not None else None,
                "cap_hold_estimate": int(cap_hold) if cap_hold is not None else None,
                "money_unit": "usd_dollars"}
        grouped.setdefault(abbr, []).append(item)
        if as_of:
            fetched.append(str(as_of))
    for team_rows in grouped.values():
        team_rows.sort(key=lambda row: (-(row["prior_salary"] or 0), row["player"]))
    status = "available" if rows else "unavailable"
    detail = None if rows else f"silver_free_agents has no rows for the {target_year} free-agent class"
    return {**base, "status": status, "detail": detail, "rows_by_team": grouped,
            "as_of": max(fetched) if fetched else None, "league_row_count": len(rows)}


def _expiring_block(inventory: dict[str, Any], team: str) -> dict[str, Any]:
    rows = list((inventory.get("rows_by_team") or {}).get(team, []))
    unknown = sum(1 for row in rows if row.get("prior_salary") is None)
    type_counts: dict[str, int] = {}
    for row in rows:
        key = row.get("fa_type") or "undeclared"
        type_counts[key] = type_counts.get(key, 0) + 1
    return {"status": inventory.get("status"), "detail": inventory.get("detail"),
            "fa_year": inventory.get("fa_year"), "rows": rows, "count": len(rows),
            "type_counts": type_counts, "known_salary_total": sum(row.get("prior_salary") or 0 for row in rows),
            "unknown_salary_count": unknown, "money_unit": "usd_dollars",
            "true_zero": inventory.get("status") == "available" and not rows,
            "source": inventory.get("source"), "as_of": inventory.get("as_of")}


def _mode(payroll: int, lines: dict[str, Any]) -> str:
    if payroll < int(lines["cap"]):
        return "below_cap"
    if payroll >= int(lines["tax"]):
        return "taxpayer"
    return "over_cap_non_taxpayer"


def _exception_availability(mechanism: str, mode: str, payroll: int, lines: dict[str, Any]) -> tuple[str, str]:
    first = int(lines["apron1"])
    second = int(lines["apron2"])
    prior_use_unknown = "prior-use ledger missing; availability is a screening state, not confirmation that the exception remains unused"
    if mode == "below_cap":
        if mechanism == "room_exception":
            return "potentially_available", "below-cap operating mode; " + prior_use_unknown
        return "not_available_in_mode", "below-cap teams use cap room and the room exception rather than MLE or bi-annual mechanisms"
    if mechanism == "room_exception":
        return "not_available_in_mode", "room exception is for below-cap operating mode"
    if mechanism in ("ntmle", "bae"):
        if mode == "taxpayer":
            return "not_available_in_mode", "taxpayer teams use the taxpayer MLE rather than the non-taxpayer MLE or bi-annual exception"
        if payroll >= first:
            return "not_available_over_first_apron", "use would hard-cap the team at the first apron and the current payroll estimate is already at or above it"
        return "potentially_available", prior_use_unknown
    if mechanism == "tmle":
        if mode != "taxpayer":
            return "not_available_in_mode", "taxpayer MLE applies to teams operating over the tax line"
        if payroll >= second:
            return "not_available_over_second_apron", "use would hard-cap the team at the second apron and the current payroll estimate is already at or above it"
        return "potentially_available", prior_use_unknown
    return "unknown", "mechanism is outside the explorer exception set"


def _exceptions_block(con, season: str, payroll: int, lines: dict[str, Any]) -> dict[str, Any]:
    rules = scaled_exception_rules(lines, season, exception_amounts_for_season(con, season))
    mode = _mode(payroll, lines)
    mechanisms: dict[str, Any] = {}
    for mechanism in ("ntmle", "tmle", "bae", "room_exception"):
        rule = rules[mechanism]
        status, detail = _exception_availability(mechanism, mode, payroll, lines)
        mechanisms[mechanism] = {"amount": int(rule["amount"]), "money_unit": "usd_dollars",
                                  "max_years": int(rule["max_years"]), "label": rule["label"],
                                  "status": status, "detail": detail,
                                  "hard_cap": rule.get("apron") or None,
                                  "amount_basis": rule.get("amount_basis")}
    return {"operating_mode": mode, "usage_ledger_status": "missing",
            "usage_detail": "the warehouse does not carry exception usage inventory, so potentially available exceptions may already have been consumed",
            "mechanisms": mechanisms}


def _tpe_block() -> dict[str, Any]:
    return {"status": "unavailable", "rows": [], "count": 0,
            "detail": "no warehouse table tracks active traded-player-exception inventory, amounts, origin dates or expiry; declared TPEs remain manual trade-machine inputs",
            "source": "warehouse inventory absent"}


def _component_status(totals: dict[str, Any]) -> dict[str, Any]:
    coverage = totals.get("component_coverage") or {}
    incomplete = sorted(key for key, value in coverage.items()
                        if isinstance(value, dict) and value.get("status") == "incomplete")
    return {"status": "partial" if incomplete else "complete", "incomplete_components": incomplete,
            "coverage": coverage}


def _team_row(con, item: dict[str, Any], season: str, inventory: dict[str, Any]) -> dict[str, Any]:
    abbr = canonical_team_abbr(item["abbreviation"])
    sheet = cap_sheet_rows(con, abbr, season)
    base = {"team": abbr, "team_name": str(item.get("full_name") or abbr)}
    if not sheet.get("ok"):
        return {**base, "ok": False, "error": sheet.get("error") or "cap sheet unavailable",
                "expiring_contracts": _expiring_block(inventory, abbr), "active_tpes": _tpe_block()}
    totals = (sheet.get("totals") or {}).get(season) or {}
    lines = (sheet.get("lines") or {}).get(season) or {}
    state = sheet.get("state") or {}
    if not totals or not lines or lines.get("unavailable"):
        return {**base, "ok": False, "error": "cap lines or payroll totals unavailable for season",
                "expiring_contracts": _expiring_block(inventory, abbr), "active_tpes": _tpe_block()}
    payroll = int(totals.get("payroll") or 0)
    components = _component_status(totals)
    exceptions = _exceptions_block(con, season, payroll, lines)
    row = {**base, "ok": True,
           "payroll": payroll,
           "roster_payroll": int(totals.get("roster_payroll") or 0),
           "dead_money": int(totals.get("dead_money") or 0),
           "cap_holds": int(totals.get("cap_holds") or 0),
           "incomplete_roster_charges": int(totals.get("incomplete_roster_charges") or 0),
           "pending_option": int(totals.get("pending_option") or 0),
           "cap_room": int(lines["cap"]) - payroll,
           "tax_room": int(lines["tax"]) - payroll,
           "room_under_apron1": int(lines["apron1"]) - payroll,
           "room_under_apron2": int(lines["apron2"]) - payroll,
           "over_cap": payroll >= int(lines["cap"]),
           "over_tax": bool(state.get("over_tax")),
           "over_apron1": bool(state.get("over_apron1")),
           "over_apron2": bool(state.get("over_apron2")),
           "money_unit": "usd_dollars",
           "component_status": components,
           "exceptions": exceptions,
           "active_tpes": _tpe_block(),
           "expiring_contracts": _expiring_block(inventory, abbr),
           "cap_lines": {"cap": int(lines["cap"]), "tax": int(lines["tax"]),
                          "apron1": int(lines["apron1"]), "apron2": int(lines["apron2"]),
                          "projected": bool(lines.get("projected")), "exact": bool(lines.get("exact")),
                          "source": lines.get("source")},
           "salary_proxy": {"basis": (sheet.get("meta") or {}).get("salary_basis"),
                             "ats_exact": (sheet.get("meta") or {}).get("ats_exact"),
                             "missing_inputs": (sheet.get("meta") or {}).get("ats_missing_inputs") or []},
           "source": (sheet.get("meta") or {}).get("source"),
           "salary_date": (sheet.get("meta") or {}).get("salary_date")}
    if row["over_apron2"]:
        row["cap_status"] = "over_second_apron"
    elif row["over_apron1"]:
        row["cap_status"] = "over_first_apron"
    elif row["over_tax"]:
        row["cap_status"] = "over_tax"
    elif row["over_cap"]:
        row["cap_status"] = "over_cap"
    else:
        row["cap_status"] = "below_cap"
    return row


def league_cap_explorer(con, season: str = "2026-27") -> dict[str, Any]:
    season = str(season or "2026-27")
    from ...sources.cba_article_vii import CBA_ARTICLE_VII_SEASONS
    if season not in CBA_ARTICLE_VII_SEASONS:
        window = f"{CBA_ARTICLE_VII_SEASONS[0]} through {CBA_ARTICLE_VII_SEASONS[-1]}"
        return {"ok": True, "season": season, "rows": [], "team_count": 0,
                "money_unit": "usd_dollars", "lines": None,
                "coverage": {"status": "no_data",
                             "note": f"no cap explorer data for {season} — CBA Article VII constants cover {window}",
                             "seasons": list(CBA_ARTICLE_VII_SEASONS)},
                "meta": {"basis": "cap_sheet_rows per team"}}
    freshness = _warehouse_freshness_key(con)
    key = (freshness, season)
    if freshness is not None:
        with _CACHE_LOCK:
            cached = _CACHE.get(key)
        if cached is not None:
            return copy.deepcopy(cached)
    inventory = _free_agent_inventory(con, season)
    rows = [_team_row(con, item, season, inventory) for item in _teams()]
    rows.sort(key=lambda row: (-(row.get("payroll") or 0), row.get("team") or ""))
    for index, row in enumerate(rows, 1):
        row["payroll_rank"] = index if row.get("ok") else None
    first_meta = {}
    errors = []
    for row in rows:
        if row.get("ok") and not first_meta:
            first_meta = {"source": "cap_sheet_rows per team", "salary_date": row.get("salary_date")}
        if not row.get("ok"):
            errors.append({"team": row.get("team"), "error": row.get("error")})
    result = {"ok": len(rows) == 30 and not errors, "season": season, "rows": rows,
              "team_count": len(rows), "money_unit": "usd_dollars",
              "lines": next((row["cap_lines"] for row in rows if row.get("ok")), None),
              "meta": {**first_meta,
                       "basis": "cap_sheet_rows per team; payroll uses the same roster, dead-money, cap-hold and roster-charge composition as /api/cap/sheet",
                       "expiring_source": "silver_free_agents",
                       "tpe_inventory_status": "missing",
                       "exception_usage_status": "missing",
                       **({"missing_teams": errors} if errors else {})}}
    if freshness is not None:
        with _CACHE_LOCK:
            if len(_CACHE) > 6:
                _CACHE.clear()
            _CACHE[key] = copy.deepcopy(result)
    return result
