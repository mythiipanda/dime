import re as _re
from typing import Any

from ..cap_rules import (
    active_hard_cap_failure,
    apron_state,
    cba_restrictions,
    hard_cap_consequences,
    matching_band,
    matching_election,
    operative_match_rule,
    parse_league_evaluation_date,
    payroll_proxy_meta,
    roster_issues,
    scenario_trace,
    transition_matching_state,
    transition_tpe_active,
    used_expanded_matching,
)
from ..signing_rules import (
    SIGNING_PROXY_DISCLOSURE,
    SIGNING_VALIDATION_VERSION,
    WAREHOUSE_EXCEPTION_AMOUNT_BASIS,
    consume_signing_exception,
    initial_exception_state,
    normalize_exception_state_input,
    validate_signing,
)
from ..cap_sheet import horizon_seasons, option_column, season_column, unroll_team_sheet
from .._core import warehouse_identity_meta
from ...contracts import (
    canonical_team_abbr,
    is_dead_money_row,
    normalize_name,
    row_kind_declared,
)
from .cba_two_way import (
    explicit_dead_money_record,
    merge_dead_rows,
    salary_row_cap_status,
    two_way_state_for_record,
    two_way_states,
)
from .cap_hold_derivation import derive_cap_holds, hold_amount
from .cap_lines import projection_cap_lines
from .cba_cap import (
    _locate_player_team,
    _match_trade_players,
    _payroll,
    _payroll_source,
    _salary_date,
)
from .waivers import WAIVER_BASIS, resolve_waiver_timing, waiver_move
from ._helpers import _warehouse_tables

_SEASON_LABEL_RE = _re.compile(r"\d{4}-\d{2}")


def _valid_season_label(season: str) -> bool:
    return bool(_SEASON_LABEL_RE.fullmatch(str(season or "")))


def _option_only_moves(moves_in: list[Any]) -> bool:
    return all(isinstance(raw, dict) and str(raw.get("kind") or "") == "option_decision"
               for raw in moves_in)


def _scenario_season(requested: str, moves_in: list[Any]) -> tuple[str, dict[int, str]]:
    entries: list[tuple[int, str]] = []
    rejected: dict[int, str] = {}
    implicit_requested = False
    for i, raw in enumerate(moves_in):
        if not isinstance(raw, dict) or str(raw.get("kind") or "") != "option_decision":
            continue
        move_season = str(raw.get("season") or "").strip()
        if not move_season:
            implicit_requested = True
            continue
        if not _valid_season_label(move_season):
            rejected[i] = (f"option decision season '{move_season}' is invalid; "
                           "use YYYY-YY")
            continue
        entries.append((i, move_season))
    distinct = sorted({season for _, season in entries})
    if implicit_requested:
        for i, move_season in entries:
            if move_season != requested:
                rejected[i] = (f"option decision for {move_season} cannot be combined "
                               f"with moves evaluated in {requested}; evaluate one season "
                               "at a time")
        return requested, rejected
    if len(distinct) == 1:
        target = distinct[0]
        if target == requested:
            return requested, rejected
        if _option_only_moves(moves_in):
            return target, rejected
        for i, move_season in entries:
            rejected[i] = (f"option decision for {move_season} cannot be combined "
                           f"with moves evaluated in {requested}; evaluate one season "
                           "at a time")
        return requested, rejected
    if len(distinct) > 1:
        for i, move_season in entries:
            if move_season != requested or requested not in distinct:
                rejected[i] = (f"option decision for {move_season} is outside scenario "
                               f"season {requested}; evaluate one season at a time")
    return requested, rejected


def _player_option_year(con, player: str, team: str, season: str) -> dict[str, Any]:
    if not _valid_season_label(season):
        return {"ok": False, "error": f"option season '{season}' is invalid; use YYYY-YY"}
    tables = _warehouse_tables(con)
    if "silver_salaries" not in tables:
        return {"ok": False, "error": "silver_salaries not in warehouse"}
    cols = {r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()}
    salary_col = season_column(season)
    option_col = option_column(season)
    missing = [name for name in (salary_col, option_col) if name not in cols]
    if missing:
        return {"ok": False,
                "error": f"per-year option data unavailable for {season}; cannot evaluate without guessing"}
    try:
        row = con.execute(
            f"SELECT {salary_col}, {option_col} FROM silver_salaries "
            "WHERE UPPER(TEAM) = UPPER(?) AND LOWER(PLAYER_NAME) = LOWER(?) LIMIT 1",
            [team, player]).fetchone()
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:200]}
    if not row:
        return {"ok": False, "error": f"could not match {player} on {team}"}
    salary, option = row
    return {"ok": True,
            "salary": int(salary) if salary is not None else None,
            "option": str(option).lower() if option else None}


def _option_decision_target(con, team: str, season: str, player: str) -> tuple[dict[str, Any] | None, str | None]:
    _total, matched, unknown = _match_trade_players(team, player, con, season)
    if unknown or not matched:
        return None, f"could not match {player} on {team}"
    year = _player_option_year(con, matched[0], team, season)
    if not year.get("ok"):
        return None, str(year.get("error") or "option year unavailable")
    if year.get("option") not in ("player", "team", "early-termination"):
        return None, f"{matched[0]} has no player, team, or early-termination option scheduled for {season}"
    amount = year.get("salary")
    if not isinstance(amount, int) or amount <= 0:
        return None, f"{matched[0]} has no salary scheduled for {season}"
    return {"player": matched[0], "option": str(year["option"]),
            "amount": amount}, None


def _option_terminates_contract(option_type: str, exercise: bool) -> bool:
    if option_type == "early-termination":
        return bool(exercise)
    return not exercise


def _option_termination_move(target: dict[str, Any], season: str,
                             exercise: bool) -> dict[str, Any] | None:
    if not _option_terminates_contract(str(target["option"]), exercise):
        return None
    action = "exercise" if exercise else "decline"
    detail = f"{action} {target['player']} {target['option']} option ({season})"
    return {"kind": "trade_out", "detail": detail,
            "amount": int(target["amount"]), "player": str(target["player"])}




def cap_lines_for_season(con, season: str) -> dict[str, Any]:
    return projection_cap_lines(con, season)


def exception_amounts_for_season(con, season: str) -> dict[str, int]:
    mapping = {"ntmle": "NTMLE_EST", "bae": "BAE_EST",
               "room_exception": "ROOM_EST", "tmle": "TMLE_EST"}
    try:
        tables = _warehouse_tables(con)
        if "silver_cap_room" not in tables:
            return {}
        cols = {r[1] for r in con.execute("PRAGMA table_info(silver_cap_room)").fetchall()}
        available = {mechanism: column for mechanism, column in mapping.items()
                     if column in cols}
        if not available:
            return {}
        row = con.execute(
            "SELECT " + ", ".join(available.values()) + " FROM silver_cap_room "
            "WHERE CAP_SEASON = ? LIMIT 1", [season]).fetchone()
    except Exception:
        return {}
    if not row:
        return {}
    amounts: dict[str, int] = {}
    for mechanism, value in zip(available, row):
        if isinstance(value, int) and not isinstance(value, bool) and value > 0:
            amounts[mechanism] = value
    return amounts


def _cap_hold_payload(con, team: str, season: str) -> dict[str, Any]:
    match = _re.match(r"(\d{4})-\d{2}$", str(season or ""))
    if not match:
        return {"rows": [], "total": 0, "active_total": 0, "unknown_count": 0,
                "money_unit": "usd_dollars", "meta": {}}
    try:
        return derive_cap_holds(con, int(match.group(1)), team)
    except Exception as exc:
        return {"rows": [], "total": 0, "active_total": 0, "unknown_count": 0,
                "money_unit": "usd_dollars",
                "meta": {"derivation_status": "error", "error": str(exc)[:200]}}


def _positive_hold_count(rows: list[dict[str, Any]]) -> int:
    return sum(1 for row in rows if hold_amount(row) > 0)


def _cap_room_charge_inputs(con, team: str, season: str) -> dict[str, Any]:
    fallback = {"players_under_contract": None, "minimum": 1_493_539,
                "minimum_source": "unavailable", "stored_charges": 0,
                "available": False}
    try:
        tables = _warehouse_tables(con)
    except Exception:
        return fallback
    if "silver_cap_room" not in tables:
        return fallback
    try:
        cols = {r[1] for r in con.execute("PRAGMA table_info(silver_cap_room)").fetchall()}
        wanted = ["PLAYERS_UNDER_CONTRACT", "ROSTER_CHARGE_MINIMUM",
                  "INCOMPLETE_ROSTER_CHARGES"]
        pick = [c for c in wanted if c in cols]
        if not pick:
            return fallback
        row = con.execute(
            "SELECT " + ", ".join(pick) + " FROM silver_cap_room "
            "WHERE UPPER(TEAM) = UPPER(?) AND CAP_SEASON = ? LIMIT 1",
            [team, season]).fetchone()
    except Exception:
        return fallback
    if not row:
        return fallback
    data = dict(zip(pick, row))
    minimum = data.get("ROSTER_CHARGE_MINIMUM")
    return {"players_under_contract": data.get("PLAYERS_UNDER_CONTRACT"),
            "minimum": int(minimum) if minimum else 1_493_539,
            "minimum_source": "warehouse" if minimum else "legacy_approximation",
            "stored_charges": int(data.get("INCOMPLETE_ROSTER_CHARGES") or 0),
            "available": True}


def _roster_charge(players: int, hold_count: int, minimum: int) -> int:
    return max(0, 12 - int(players) - int(hold_count)) * int(minimum)


def _season_salary_value(row: dict[str, Any], season: str) -> object:
    value = row.get(season_column(season))
    if value is None and str(row.get("_season") or "") == season:
        value = row.get("SALARY")
    return value


def _classified_sheet_rows(rows: list[dict[str, Any]], con, season: str,
                           tables: set[str], seasons: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    states = two_way_states(con, season, tables)
    standard: list[dict[str, Any]] = []
    inferred_dead: list[dict[str, Any]] = []
    unknown: dict[str, set[str]] = {}
    for row in rows:
        if explicit_dead_money_record(row):
            continue
        row_team = canonical_team_abbr(row.get("TEAM"))
        state = two_way_state_for_record(
            states, row.get("PLAYER_NAME"), row.get("PLAYER_ID"))
        base_evidence = dict(row)
        base_evidence["salary"] = _season_salary_value(row, season)
        base_status = salary_row_cap_status(base_evidence, state, row_team, season)
        if base_status.get("dead_entry") is not None:
            inferred_dead.append(base_status["dead_entry"])
        counts_by_season: dict[str, bool] = {}
        for label in seasons:
            evidence = dict(row)
            evidence["salary"] = _season_salary_value(row, label)
            status = salary_row_cap_status(evidence, state, row_team, label)
            counts_by_season[label] = bool(status["counts_as_standard"])
            if status.get("two_way_classification_unknown"):
                player = str(row.get("PLAYER_NAME") or "")
                unknown.setdefault(player, set()).add(label)
        if any(counts_by_season.values()):
            annotated = dict(row)
            annotated["_counts_as_standard_by_season"] = counts_by_season
            standard.append(annotated)
    unknown_rows = [{"player": player, "seasons": sorted(labels)}
                    for player, labels in sorted(unknown.items())]
    return standard, inferred_dead, unknown_rows


def _row_kind_present(names: list[str]) -> bool:
    return row_kind_declared(names)


def _dead_money_components(con, team: str, seasons: list[str],
                           inferred: list[dict[str, Any]] | None = None,
                           current_season: str | None = None) -> tuple[dict[str, list[dict[str, Any]]], set[str]]:
    details: dict[str, list[dict[str, Any]]] = {}
    available: set[str] = set()
    team_code = canonical_team_abbr(team)
    for label in seasons:
        try:
            _payroll_total, _players, dead = _payroll(team, con, label)
        except Exception:
            details[label] = []
            continue
        rows = []
        for row in dead:
            if row.get("salary") is None and not row.get("amount_unknown"):
                continue
            item = {"player": str(row.get("player") or ""),
                    "team": str(row.get("team") or team).upper(),
                    "salary": (int(row.get("salary") or 0)
                               if row.get("salary") is not None else None)}
            if row.get("row_kind") or row.get("ROW_KIND"):
                item["row_kind"] = "dead_money"
            if row.get("basis"):
                item["basis"] = row.get("basis")
            if row.get("amount_unknown"):
                item["amount_unknown"] = True
            rows.append(item)
        if inferred and label == current_season:
            rows = merge_dead_rows(rows, inferred, team_code)
        rows.sort(key=lambda row: (-int(row.get("salary") or 0), str(row.get("player") or "")))
        details[label] = rows
        available.add(label)
    return details, available


def cap_sheet_rows(con, team: str, season: str) -> dict[str, Any]:
    tables = _warehouse_tables(con)
    if "silver_salaries" not in tables:
        return {"ok": False, "error": "silver_salaries not in warehouse"}
    try:
        cur = con.execute("SELECT * FROM silver_salaries")
        names = [d[0] for d in cur.description]
        team_code = canonical_team_abbr(team)
        rows = []
        for values in cur.fetchall():
            row = dict(zip(names, values))
            row["TEAM"] = canonical_team_abbr(row.get("TEAM"))
            if row["TEAM"] == team_code:
                rows.append(row)
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:200]}
    if not rows:
        return {"ok": False, "error": f"no silver_salaries rows for {team}"}
    if "silver_cap_players" in tables:
        try:
            type_rows = con.execute(
                "SELECT player, contract_type FROM silver_cap_players "
                "WHERE UPPER(team) = UPPER(?) AND _season = (SELECT MAX(_season) FROM silver_cap_players)",
                [team]).fetchall()
            types = {str(r[0]).lower(): str(r[1] or "") for r in type_rows}
            for row in rows:
                hit = types.get(str(row.get("PLAYER_NAME") or "").lower())
                if hit:
                    row["contract_type"] = hit
        except Exception:
            pass
    seasons = horizon_seasons(rows)
    standard_rows, inferred_dead, unknown_classifications = _classified_sheet_rows(
        rows, con, season, tables, seasons)
    row_kinds_declared = _row_kind_present(names)
    roster_rows = [row for row in standard_rows
                   if not row_kinds_declared or not is_dead_money_row(row)]
    sheet = unroll_team_sheet(roster_rows, season, seasons)
    dead_details, dead_available = _dead_money_components(
        con, team, sheet["seasons"], inferred_dead, season)
    totals: dict[str, dict[str, Any]] = {}
    for label in sheet["seasons"]:
        base = sheet["totals"].get(label, {"committed": 0, "pending_option": 0})
        detail = dead_details.get(label, [])
        dead_total = sum(int(row.get("salary") or 0) for row in detail)
        dead_unknown = any(row.get("amount_unknown") for row in detail)
        roster_payroll = int(base["committed"])
        totals[label] = {"committed": roster_payroll + dead_total,
                         "roster_payroll": roster_payroll,
                         "pending_option": base["pending_option"],
                         "dead_money": dead_total,
                         "dead_money_detail": detail,
                         "cap_holds": 0,
                         "incomplete_roster_charges": 0,
                         "component_availability": {
                             "committed": True,
                             "roster_payroll": row_kinds_declared,
                             "pending_option": True,
                             "dead_money": (row_kinds_declared and label in dead_available
                                            and not dead_unknown),
                             "cap_holds": False,
                             "incomplete_roster_charges": False,
                         }}
    holds_note = ("cap_holds are active expired-contract holds; option-dependent "
                  "potential holds are detailed but excluded until an explicit "
                  "contract-ending option decision, and incomplete_roster_charges count positive "
                  "active holds as occupied roster spots")
    hold_payloads: dict[str, dict[str, Any]] = {}
    if "silver_cap_room" in tables:
        try:
            holds = con.execute(
                "SELECT CAP_SEASON, FA_HOLDS_EST, INCOMPLETE_ROSTER_CHARGES "
                "FROM silver_cap_room WHERE UPPER(TEAM) = UPPER(?)", [team]).fetchall()
            for r in holds:
                label = str(r[0])
                if label not in totals:
                    continue
                payload = _cap_hold_payload(con, team, label)
                hold_payloads[label] = payload
                rows_for_label = list(payload.get("rows") or [])
                if rows_for_label or payload.get("meta", {}).get("derivation_status"):
                    totals[label]["cap_holds"] = int(payload.get("active_total") or 0)
                else:
                    totals[label]["cap_holds"] = int(r[1] or 0)
                charge_inputs = _cap_room_charge_inputs(con, team, label)
                players = charge_inputs.get("players_under_contract")
                active_rows = [item for item in rows_for_label
                               if item.get("active_in_baseline")]
                if players is not None:
                    totals[label]["incomplete_roster_charges"] = _roster_charge(
                        int(players), _positive_hold_count(active_rows),
                        int(charge_inputs["minimum"]))
                else:
                    totals[label]["incomplete_roster_charges"] = int(r[2] or 0)
                availability = totals[label]["component_availability"]
                hold_status = str(payload.get("meta", {}).get("derivation_status") or "")
                availability["cap_holds"] = bool(
                    r[1] is not None or (hold_status and hold_status != "error"))
                availability["incomplete_roster_charges"] = bool(
                    players is not None or r[2] is not None)
        except Exception:
            pass
    for label, entry in totals.items():
        entry["payroll"] = (entry["committed"] + entry["cap_holds"]
                            + entry["incomplete_roster_charges"])
        availability = entry["component_availability"]
        coverage: dict[str, dict[str, Any]] = {}
        for name in ("committed", "roster_payroll", "pending_option"):
            coverage[name] = {"status": "complete" if availability.get(name) else "incomplete",
                              "true_zero": False,
                              "detail": None if availability.get(name) else "row kinds not declared in warehouse"}
        detail_rows = list(entry.get("dead_money_detail") or [])
        unknown_dead = [row for row in detail_rows
                        if row.get("amount_unknown") or row.get("salary") is None]
        if not availability.get("dead_money"):
            coverage["dead_money"] = {"status": "incomplete", "true_zero": False,
                                      "detail": (f"{len(unknown_dead)} dead-money row(s) with unknown amounts"
                                                 if unknown_dead else "dead-money coverage incomplete")}
        elif not detail_rows or int(entry.get("dead_money") or 0) == 0:
            coverage["dead_money"] = {"status": "complete", "true_zero": True,
                                      "detail": "no dead-money obligations carried"}
        else:
            coverage["dead_money"] = {"status": "complete", "true_zero": False, "detail": None}
        if not availability.get("cap_holds"):
            coverage["cap_holds"] = {"status": "incomplete", "true_zero": False,
                                     "detail": "cap-hold derivation unavailable for this season"}
        elif int(entry.get("cap_holds") or 0) == 0:
            coverage["cap_holds"] = {"status": "complete", "true_zero": True,
                                     "detail": "no active cap holds"}
        else:
            coverage["cap_holds"] = {"status": "complete", "true_zero": False, "detail": None}
        if not availability.get("incomplete_roster_charges"):
            coverage["incomplete_roster_charges"] = {"status": "incomplete", "true_zero": False,
                                                     "detail": "roster-charge inputs unavailable for this season"}
        elif int(entry.get("incomplete_roster_charges") or 0) == 0:
            coverage["incomplete_roster_charges"] = {"status": "complete", "true_zero": True,
                                                     "detail": "no incomplete-roster charges"}
        else:
            coverage["incomplete_roster_charges"] = {"status": "complete", "true_zero": False, "detail": None}
        entry["component_coverage"] = coverage
    lines_by_season: dict[str, Any] = {}
    for label in totals:
        lres = cap_lines_for_season(con, label)
        if lres["ok"]:
            lines_by_season[label] = {
                **lres["lines"], "projected": lres["projected"],
                "source": lres["source"], "exact": lres["exact"],
                "approximation_basis": lres["approximation_basis"]}
        else:
            lines_by_season[label] = {"unavailable": True, "error": lres["error"]}
    current = cap_lines_for_season(con, season)
    committed_now = totals.get(season, {}).get("payroll", 0)
    projected = False
    if current["ok"]:
        projected = bool(current["projected"])
        state = apron_state(int(committed_now), current["lines"])
        state["room_under_apron2"] = state["room_apron2"]
        state["cap_lines_source"] = current["source"]
        state["cap_lines_exact"] = current["exact"]
        if current["approximation_basis"]:
            state["approximation_basis"] = current["approximation_basis"]
    else:
        state = {"unavailable": True, "error": current["error"]}
    return {"ok": True, "team": str(team).upper(), "season": season,
            "lines": lines_by_season, "lines_projected": projected,
            "players": sheet["players"], "totals": totals,
            "dead_money_detail": dead_details.get(season, []),
            "dead_money_unit": "usd_dollars",
            "cap_hold_details": (hold_payloads.get(season) or {}).get("rows", []),
            "cap_hold_money_unit": "usd_dollars",
            "state": state,
            "meta": {"holds_note": holds_note, "season_columns": sheet["seasons"],
                     "players_inventory": {
                         "semantics": "rows counting as standard in at least one horizon season",
                         "per_season_field": "years[].counts_as_standard"},
                     "unrolling": "shared.tools.cap_sheet",
                     **warehouse_identity_meta(),
                     "source": _payroll_source(con), "salary_date": _salary_date(con),
                     "season": season,
                     **({"two_way_classification_unknown": unknown_classifications}
                        if unknown_classifications else {}),
                     "cap_hold_derivation": (hold_payloads.get(season) or {}).get("meta", {}),
                     **payroll_proxy_meta()}}


def _move_delta(move: dict[str, Any]) -> int:
    amount = int(move.get("amount") or 0)
    return -amount if move.get("kind") in ("trade_out", "waive") else amount


def _hold_index(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {normalize_name(row.get("player") or row.get("PLAYER_NAME")): row
            for row in rows if row.get("player") or row.get("PLAYER_NAME")}


def _match_hold(index: dict[str, dict[str, Any]], name: object) -> dict[str, Any] | None:
    return index.get(normalize_name(name))


def _option_dependency_error(hold: dict[str, Any] | None, activated: set[str],
                             action: str) -> str | None:
    if hold is None:
        return None
    key = normalize_name(hold.get("player"))
    if (hold.get("scenario_dependency") == "option_decision_required"
            and key not in activated):
        fa_type = str(hold.get("fa_type") or hold.get("FA_TYPE") or "").lower()
        requirement = ("the early termination option to be exercised"
                       if fa_type == "early_termination" else
                       "a prior option decision decline")
        return (f"{action} {hold.get('player')} requires {requirement}; "
                "the option salary is still committed")
    return None


def _hold_inclusion(rows: list[dict[str, Any]], activated: set[str],
                    extinguished: set[str]) -> tuple[list[dict[str, Any]], int, int]:
    detailed = []
    total = 0
    for row in rows:
        key = normalize_name(row.get("player") or row.get("PLAYER_NAME"))
        active = bool(row.get("active_in_baseline"))
        include = ((active or key in activated) and key not in extinguished
                   and row.get("cap_hold") is not None)
        amount = hold_amount(row) if include else 0
        total += amount
        detailed.append({**row, "included_in_team_salary": include,
                         "included_amount": amount,
                         "included_money_unit": "usd_dollars"})
    included = [row for row in detailed if row["included_in_team_salary"]]
    return detailed, total, _positive_hold_count(included)


def _charge_players(room_inputs: dict[str, Any], roster_count: int) -> int:
    value = room_inputs.get("players_under_contract")
    return int(value) if value is not None else int(roster_count)


def _money_state(sequence: dict[str, Any], committed: int, roster_delta: int,
                 activated: set[str], extinguished: set[str]) -> dict[str, Any]:
    details, holds, hold_count = _hold_inclusion(
        sequence["hold_rows"], activated, extinguished)
    players = int(sequence["charge_players_before"]) + int(roster_delta)
    if sequence["charge_inputs"].get("available"):
        charges = _roster_charge(
            players, hold_count, int(sequence["charge_inputs"]["minimum"]))
    else:
        charges = 0
    return {"committed_payroll": int(committed), "cap_holds": holds,
            "roster_charges": charges, "hold_count": hold_count,
            "charge_players": players, "details": details,
            "team_salary": int(committed) + holds + charges}


def _sequence_money_state(sequence: dict[str, Any]) -> dict[str, Any]:
    return _money_state(sequence, int(sequence["running_payroll"]),
                        int(sequence["roster_delta"]),
                        sequence["activated_option_holds"],
                        sequence["extinguished_holds"])


def _signing_validation_team_salary(sequence: dict[str, Any],
                                    money_before: dict[str, Any],
                                    hold_match: dict[str, Any] | None) -> int:
    validation_team_salary = int(money_before["team_salary"])
    hold_count_after = int(money_before["hold_count"])
    if hold_match is not None:
        key = normalize_name(hold_match.get("player"))
        detail = next((row for row in money_before["details"]
                       if normalize_name(row.get("player")) == key), None)
        if detail is not None and detail.get("included_in_team_salary"):
            validation_team_salary -= int(detail.get("included_amount") or 0)
            if hold_amount(detail) > 0:
                hold_count_after -= 1
    if sequence["charge_inputs"].get("available"):
        minimum = int(sequence["charge_inputs"]["minimum"])
        players_before = int(money_before["charge_players"])
        charge_before = _roster_charge(
            players_before, int(money_before["hold_count"]), minimum)
        charge_after = _roster_charge(
            players_before + 1, hold_count_after, minimum)
        validation_team_salary += charge_after - charge_before
    return validation_team_salary


def _baseline_money_state(sequence: dict[str, Any], pay_before: int) -> dict[str, Any]:
    return _money_state(sequence, int(pay_before), 0, set(), set())


def _merge_hard_cap_labels(*values: str) -> str:
    merged: list[str] = []
    for value in values:
        for part in str(value or "").split("+"):
            if part and part not in merged:
                merged.append(part)
    return "+".join(merged)


def _exception_override_errors(declared: Any, current: dict[str, Any],
                               adopt_initial: bool) -> tuple[dict[str, Any] | None, list[str], bool]:
    normalized, errors = normalize_exception_state_input(declared)
    if errors:
        return None, [error if "override rejected" in error else
                      f"{error}; exception_state override rejected"
                      for error in errors], True
    if normalized is None or adopt_initial:
        return normalized, [], False
    conflicts: list[str] = []
    for key in declared:
        if key in normalized and normalized[key] != current.get(key):
            conflicts.append(
                f"exception_state.{key} is fixed at scenario start: declared "
                f"{normalized[key]!r} but cumulative state is {current.get(key)!r}; "
                "override rejected")
    return normalized, conflicts, False


def _record_hard_cap_trigger(sequence: dict[str, Any], transaction: str,
                             move_index: int, hard_cap: str, active: bool) -> None:
    for apron in str(hard_cap or "").split("+"):
        if apron:
            sequence["hard_cap_trigger_events"].append({
                "transaction": transaction, "move_index": move_index,
                "apron": apron, "status": "active" if active else "prohibited"})


def _validated_signing_move(raw: dict[str, Any], move_index: int, team: str,
                            payroll_before: int, lines: dict[str, Any],
                            exception_state: dict[str, Any],
                            active_hard_caps: list[str], season: str,
                            team_salary_before: int,
                            sequence_amounts: dict[str, int] | None = None
                            ) -> tuple[dict[str, Any] | None, dict[str, Any], str | None]:
    validation_input = {key: value for key, value in raw.items()
                        if key != "exception_state"}
    validation = validate_signing(
        validation_input, team=team, payroll_before=payroll_before, lines=lines,
        exception_state=exception_state, active_hard_caps=active_hard_caps,
        season=season, team_salary_before=team_salary_before,
        exception_amounts=sequence_amounts,
        exception_amounts_source=WAREHOUSE_EXCEPTION_AMOUNT_BASIS)
    validation["move_index"] = move_index
    if validation["input_errors"]:
        return None, validation, "; ".join(validation["input_errors"])
    display = str(raw.get("label") or raw.get("player")
                  or f"${validation['amount'] / 1_000_000:g}M signing")
    move = {"kind": "signing", "detail": f"sign {display}",
            "amount": validation["team_salary_hit"], "validation": validation}
    if raw.get("player"):
        move["player"] = str(raw.get("player"))
    return move, validation, None


def _initial_sequence_state(payload: dict[str, Any], pay_before: int,
                            errors: list[dict[str, str]],
                            hold_rows: list[dict[str, Any]],
                            charge_inputs: dict[str, Any],
                            roster: list[dict[str, Any]]) -> dict[str, Any]:
    roster_count = len(roster)
    contracted_players = {normalize_name(row.get("player"))
                          for row in roster if int(row.get("salary") or 0) > 0}
    exception_state = initial_exception_state()
    exception_state_seeded = False
    if "exception_state" in payload:
        normalized, state_errors = normalize_exception_state_input(
            payload.get("exception_state"))
        if state_errors:
            for error in state_errors:
                errors.append({"move": "scenario", "error": error})
        elif normalized is not None:
            exception_state = normalized
            exception_state_seeded = True
    return {
        "moves": [],
        "errors": list(errors),
        "running_payroll": int(pay_before),
        "roster_delta": 0,
        "hold_rows": list(hold_rows),
        "hold_index": _hold_index(list(hold_rows)),
        "activated_option_holds": set(),
        "extinguished_holds": set(),
        "cap_hold_events": [],
        "charge_inputs": dict(charge_inputs),
        "charge_players_before": _charge_players(charge_inputs, roster_count),
        "exception_state": exception_state,
        "exception_state_open": True,
        "exception_state_seeded": exception_state_seeded,
        "active_hard_caps": [],
        "hard_cap_trigger_events": [],
        "issues": [],
        "signing_validations": [],
        "signing_blocking": [],
        "signing_advisory": [],
        "signed_players": set(),
        "contracted_players": contracted_players,
        "terminated_players": set(),
        "option_decisions": {},
        "illegal_move_indices": [],
        "unvalidated_move_indices": [],
        "matching": None,
        "trade_group": None,
    }


def _add_move_error(sequence: dict[str, Any], move_index: int, error: str) -> None:
    sequence["errors"].append({"move": str(move_index), "error": error})


def _ensure_trade_group(sequence: dict[str, Any], move_index: int,
                        lines: dict[str, Any]) -> dict[str, Any]:
    group = sequence.get("trade_group")
    if group is None:
        team_salary = int(_sequence_money_state(sequence)["team_salary"])
        group = {
            "start_index": move_index,
            "end_index": move_index,
            "payroll_before": int(sequence["running_payroll"]),
            "payroll_after": int(sequence["running_payroll"]),
            "team_salary_before": team_salary,
            "cap_room_before": int(lines["cap"]) - team_salary,
            "in_names": [], "out_names": [],
            "in_total": 0, "out_total": 0,
            "evaluation_day": sequence.get("evaluation_day"),
        }
        sequence["trade_group"] = group
    return group


def _activate_hard_caps(sequence: dict[str, Any], hard_cap: str) -> None:
    for apron in str(hard_cap or "").split("+"):
        if apron and apron not in sequence["active_hard_caps"]:
            sequence["active_hard_caps"].append(apron)


def _trade_matching_verdict(team: str, group: dict[str, Any],
                            lines: dict[str, Any], season: str) -> tuple[dict[str, Any], list[str], bool, dict[str, Any]]:
    in_total = int(group["in_total"])
    out_total = int(group["out_total"])
    payroll_after = int(group["payroll_after"])
    payroll_before = int(group["payroll_before"])
    post_state = apron_state(payroll_after, lines)
    room_before = max(0, int(group.get("cap_room_before", lines["cap"] - payroll_before)))
    aggregates = len(group["out_names"]) > 1
    cushion = 0 if post_state["over_apron1"] else 250_000
    transition = transition_matching_state(
        season, group.get("evaluation_day"), in_total, out_total,
        bool(post_state["over_apron1"]))
    expanded_matching = used_expanded_matching(
        in_total, out_total, room_before, cushion=cushion)
    if transition["applicable"]:
        expanded_matching = False
    election = matching_election(
        in_total, out_total, room_before, cushion,
        len(group["out_names"]), expanded_matching,
        transition_tpe=bool(transition["applicable"]))
    issues: list[str] = []
    if post_state["over_apron2"] and aggregates:
        issues.append("cannot aggregate salaries above the second apron")
        matching = {"incoming": in_total, "outgoing": out_total, "legal": False,
                    "match_rule": "no aggregation (above the second apron)",
                    "allowed_incoming": 0, **election}
    else:
        band = matching_band(
            out_total, bool(post_state["over_apron1"]), room_before,
            season=season, lines=lines,
            apron_match_percent=int(transition["apron_match_percent"]))
        rule = operative_match_rule(band["match_rule"], election)
        matching = {"incoming": in_total, "outgoing": out_total,
                    "allowed_incoming": band["allowed_incoming"],
                    "match_rule": rule,
                    "legal": in_total <= band["allowed_incoming"], **election}
        if not matching["legal"]:
            issues.append(f"{team} takes back too much "
                          f"(${in_total:,} vs {band['allowed_incoming']:,} "
                          f"allowed under {rule})")
    return matching, issues, expanded_matching, post_state


def _close_trade_group(sequence: dict[str, Any], team: str,
                       lines: dict[str, Any], season: str) -> None:
    group = sequence.get("trade_group")
    if group is None:
        return
    sequence["trade_group"] = None
    if not group["out_names"] or not group["in_names"]:
        return
    matching, matching_issues, expanded_matching, _post_state = _trade_matching_verdict(
        team, group, lines, season)
    matching["evaluation_move_index"] = group["end_index"]
    matching["post_trade_payroll"] = int(group["payroll_after"])
    consequence = hard_cap_consequences(
        team, int(group["payroll_after"]), aggregates=len(group["out_names"]) > 1,
        expanded_matching=expanded_matching, lines=lines)
    issues: list[str] = []
    active_failure = active_hard_cap_failure(
        int(group["payroll_after"]), sequence["active_hard_caps"], lines,
        transaction="trade")
    if active_failure:
        issues.append(f"{team} cannot complete the trade because {active_failure}; "
                      "the transaction is prohibited")
    issues.extend(consequence["issues"])
    issues.extend(matching_issues)
    sequence["issues"].extend(issues)
    sequence["matching"] = matching
    if active_failure or consequence["violations"] or not matching.get("legal"):
        sequence["illegal_move_indices"].extend(
            range(int(group["start_index"]), int(group["end_index"]) + 1))
    activated = bool(consequence["hard_cap"] and not consequence["violations"]
                     and not active_failure and matching.get("legal"))
    _record_hard_cap_trigger(sequence, "trade", int(group["end_index"]),
                             str(consequence["hard_cap"]), activated)
    if activated:
        _activate_hard_caps(sequence, consequence["hard_cap"])


def _prepare_signing_exception_state(raw: dict[str, Any], move_index: int,
                                     sequence: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    if "exception_state" not in raw:
        sequence["exception_state_open"] = False
        return raw, False
    declared = raw.get("exception_state")
    adopt_initial = bool(sequence["exception_state_open"]
                         and not sequence["exception_state_seeded"])
    normalized, override_errors, normalization_failed = _exception_override_errors(
        declared, sequence["exception_state"], adopt_initial)
    if override_errors:
        for error in override_errors:
            _add_move_error(sequence, move_index, error)
    elif normalized is not None and adopt_initial and isinstance(declared, dict):
        seed = dict(sequence["exception_state"])
        for key in declared:
            if key in normalized:
                seed[key] = normalized[key]
        sequence["exception_state"] = initial_exception_state(seed)
        sequence["exception_state_seeded"] = True
    sequence["exception_state_open"] = False
    stripped = {key: value for key, value in raw.items() if key != "exception_state"}
    return stripped, normalization_failed


def _hold_lifecycle_status(hold: dict[str, Any], sequence: dict[str, Any]) -> str:
    key = normalize_name(hold.get("player"))
    if key in sequence["extinguished_holds"]:
        event = next((item for item in reversed(sequence["cap_hold_events"])
                      if normalize_name(item.get("player")) == key), {})
        return str(event.get("kind") or "extinguished")
    if bool(hold.get("active_in_baseline")) or key in sequence["activated_option_holds"]:
        return "active"
    return "inactive"


def _extinguish_hold(hold: dict[str, Any], sequence: dict[str, Any],
                     kind: str) -> None:
    key = normalize_name(hold.get("player"))
    sequence["extinguished_holds"].add(key)
    event = {"kind": kind, "player": hold.get("player"),
             "amount": hold.get("cap_hold"),
             "money_unit": "usd_dollars"}
    if kind == "renounced":
        event["scenario_dependency"] = hold.get("scenario_dependency")
    sequence["cap_hold_events"].append(event)


def _process_signing(raw: dict[str, Any], move_index: int, team: str,
                     season: str, lines: dict[str, Any],
                     sequence: dict[str, Any]) -> None:
    hold_match = _match_hold(
        sequence["hold_index"], raw.get("player") or raw.get("label"))
    option_error = _option_dependency_error(
        hold_match, sequence["activated_option_holds"], "signing")
    if option_error is not None:
        _add_move_error(sequence, move_index, option_error)
        return
    player_name = str(raw.get("player") or raw.get("label") or "").strip()
    player_key = normalize_name(player_name)
    if player_key and player_key in sequence["signed_players"]:
        _add_move_error(sequence, move_index,
                        f"signing {player_name} is an incoherent move: {player_name} is already under contract in this scenario")
        return
    if (player_key and player_key in sequence["contracted_players"]
            and player_key not in sequence["terminated_players"]):
        _add_move_error(sequence, move_index,
                        f"signing {player_name} is an incoherent move: {player_name} is already under contract with {team} for {season}")
        return
    money_before = _sequence_money_state(sequence)
    validation_team_salary = _signing_validation_team_salary(
        sequence, money_before, hold_match)
    validation_raw, exception_state_invalid = _prepare_signing_exception_state(
        raw, move_index, sequence)
    if exception_state_invalid:
        validation = validate_signing(
            raw, team=team, payroll_before=int(sequence["running_payroll"]),
            lines=lines, active_hard_caps=sequence["active_hard_caps"],
            season=season,
            team_salary_before=validation_team_salary,
            exception_amounts=sequence.get("exception_amounts") or {},
            exception_amounts_source=WAREHOUSE_EXCEPTION_AMOUNT_BASIS)
        validation["move_index"] = move_index
        sequence["signing_validations"].append(validation)
        return
    move, validation, error = _validated_signing_move(
        validation_raw, move_index, team, int(sequence["running_payroll"]), lines,
        sequence["exception_state"], sequence["active_hard_caps"], season,
        validation_team_salary, sequence.get("exception_amounts") or {})
    if error:
        _add_move_error(sequence, move_index, str(error))
        return
    sequence["moves"].append(move)
    sequence["signing_validations"].append(validation)
    player = str(validation.get("player") or "signing")
    sequence["signed_players"].add(normalize_name(player))
    if validation["outcome"] == "illegal":
        sequence["illegal_move_indices"].append(move_index)
    elif not validation["legal"]:
        sequence["unvalidated_move_indices"].append(move_index)
    blocking = [f"{player}: {issue}" for issue in validation["blocking_issues"]]
    sequence["signing_blocking"].extend(blocking)
    sequence["issues"].extend(blocking)
    sequence["signing_advisory"].extend(
        f"{player}: {issue}" for issue in validation["advisory_issues"])
    _record_hard_cap_trigger(sequence, "signing", move_index,
                             str(validation["hard_cap_trigger"]),
                             bool(validation["legal"]))
    if validation["legal"]:
        sequence["exception_state"] = consume_signing_exception(
            sequence["exception_state"], validation)
        _activate_hard_caps(sequence, validation["hard_cap_trigger"])
    sequence["running_payroll"] += int(move["amount"])
    sequence["roster_delta"] += 1
    if hold_match is not None and _hold_lifecycle_status(hold_match, sequence) == "active":
        _extinguish_hold(hold_match, sequence, "signed")


def _process_trade_out(con, raw: dict[str, Any], move_index: int, team: str,
                       season: str, lines: dict[str, Any],
                       roster: list[dict[str, Any]],
                       sequence: dict[str, Any]) -> None:
    player = str(raw.get("player") or "").strip()
    if not player:
        _add_move_error(sequence, move_index, "trade_out needs a player")
        return
    if normalize_name(player) in sequence["signed_players"]:
        _add_move_error(
            sequence, move_index,
            f"trade_out of {player} after a same-scenario signing is unsupported "
            "sign-and-trade sequencing; atomic sign-and-trade, BYC, and coupled "
            "hard-cap treatment are outside cap scenario validation v1")
        return
    _total, matched, unknown = _match_trade_players(team, player, con, season)
    if unknown or not matched:
        _add_move_error(sequence, move_index, f"could not match {player} on {team}")
        return
    hit = next((p for p in roster if p["player"] == matched[0]), None)
    amount = int((hit or {}).get("salary") or 0)
    move = {"kind": "trade_out", "detail": f"out {matched[0]}",
            "amount": amount}
    group = _ensure_trade_group(sequence, move_index, lines)
    sequence["moves"].append(move)
    sequence["running_payroll"] += _move_delta(move)
    sequence["roster_delta"] -= 1
    sequence["terminated_players"].add(normalize_name(matched[0]))
    group["end_index"] = move_index
    group["payroll_after"] = int(sequence["running_payroll"])
    group["out_names"].append(matched[0])
    group["out_total"] += amount


def _process_trade_in(con, raw: dict[str, Any], move_index: int, team: str,
                      season: str, lines: dict[str, Any],
                      sequence: dict[str, Any]) -> None:
    player = str(raw.get("player") or "").strip()
    if not player:
        _add_move_error(sequence, move_index, "trade_in needs a player")
        return
    found = _locate_player_team(player, con, season)
    if found is None:
        _add_move_error(sequence, move_index, f"could not locate {player}")
        return
    cname, cteam, csal = found
    if str(cteam).upper() == team:
        _add_move_error(sequence, move_index, f"{cname} is already on {team}")
        return
    salary = int(csal or 0)
    move = {"kind": "trade_in",
            "detail": f"in {cname} (from {cteam})", "amount": salary}
    group = _ensure_trade_group(sequence, move_index, lines)
    sequence["moves"].append(move)
    sequence["running_payroll"] += _move_delta(move)
    sequence["roster_delta"] += 1
    group["end_index"] = move_index
    group["payroll_after"] = int(sequence["running_payroll"])
    group["in_names"].append(cname)
    group["in_total"] += salary


def _process_waiver(con, raw: dict[str, Any], move_index: int, team: str,
                    season: str, roster: list[dict[str, Any]],
                    waiver_timing: dict[str, Any],
                    sequence: dict[str, Any]) -> None:
    player = str(raw.get("player") or "").strip()
    stretch = bool(raw.get("stretch"))
    _total, matched, unknown = _match_trade_players(team, player, con, season)
    if unknown or not matched:
        _add_move_error(sequence, move_index, f"could not match {player} on {team}")
        return
    hit = next((p for p in roster if p["player"] == matched[0]), None)
    amount = int((hit or {}).get("salary") or 0)
    move = waiver_move(con, team, matched[0], amount, season, stretch,
                       timing=waiver_timing)
    sequence["moves"].append(move)
    sequence["running_payroll"] += _move_delta(move)
    sequence["roster_delta"] -= 1
    sequence["terminated_players"].add(normalize_name(matched[0]))


def _ordered_option_decision_error(sequence: dict[str, Any], player: str,
                                   season: str, decision: str) -> str | None:
    key = (normalize_name(player), season)
    prior = sequence["option_decisions"].get(key)
    if prior is None:
        return None
    if prior == decision:
        return f"{player} option is already {decision} in this scenario"
    return (f"{player} option decision {decision} contradicts the prior "
            f"{prior} decision in this scenario")


def _activate_option_hold(sequence: dict[str, Any], player: str,
                          option_type: str) -> None:
    hold_match = _match_hold(sequence["hold_index"], player)
    if hold_match is None:
        return
    key = normalize_name(hold_match.get("player"))
    if key in sequence["activated_option_holds"]:
        return
    sequence["activated_option_holds"].add(key)
    event_kind = ("early_termination_exercised" if option_type == "early-termination"
                  else "option_declined")
    sequence["cap_hold_events"].append({
        "kind": event_kind, "player": hold_match.get("player"),
        "amount": hold_match.get("cap_hold"),
        "money_unit": "usd_dollars"})


def _process_option(con, raw: dict[str, Any], move_index: int, team: str,
                    season: str, rejected_options: dict[int, str],
                    sequence: dict[str, Any]) -> None:
    player = str(raw.get("player") or "").strip()
    exercise = bool(raw.get("exercise", True))
    move_season = str(raw.get("season") or season).strip() or season
    if move_index in rejected_options:
        return
    if move_season != season:
        _add_move_error(
            sequence, move_index,
            f"option decision for {move_season} is outside scenario season {season}; evaluate one season at a time")
        return
    target, error = _option_decision_target(con, team, season, player)
    if error:
        _add_move_error(sequence, move_index, error)
        return
    decision = "exercised" if exercise else "declined"
    decision_error = _ordered_option_decision_error(
        sequence, str(target["player"]), move_season, decision)
    if decision_error:
        _add_move_error(sequence, move_index, decision_error)
        return
    sequence["option_decisions"][(normalize_name(target["player"]), move_season)] = decision
    move = _option_termination_move(target, season, exercise)
    if move is None:
        return
    option_key = normalize_name(move.get("player"))
    sequence["terminated_players"].add(option_key)
    sequence["moves"].append(move)
    sequence["running_payroll"] += _move_delta(move)
    sequence["roster_delta"] -= 1
    _activate_option_hold(sequence, str(move.get("player")), str(target["option"]))


def _process_renounce(raw: dict[str, Any], move_index: int, team: str,
                      sequence: dict[str, Any]) -> None:
    player = str(raw.get("player") or raw.get("label") or "").strip()
    if not player:
        _add_move_error(sequence, move_index, "renounce needs a player")
        return
    hold_match = _match_hold(sequence["hold_index"], player)
    if hold_match is None:
        _add_move_error(sequence, move_index,
                        f"no {team} free-agent cap hold found for {player}")
        return
    option_error = _option_dependency_error(
        hold_match, sequence["activated_option_holds"], "renouncing")
    if option_error is not None:
        _add_move_error(sequence, move_index, option_error)
        return
    status = _hold_lifecycle_status(hold_match, sequence)
    if status == "renounced":
        _add_move_error(sequence, move_index,
                        f"{player} is already renounced in this scenario")
        return
    if status != "active":
        _add_move_error(sequence, move_index,
                        f"{player} has no active cap hold to renounce")
        return
    _extinguish_hold(hold_match, sequence, "renounced")


def _process_scenario_move(con, raw: Any, move_index: int, team: str,
                           season: str, lines: dict[str, Any],
                           roster: list[dict[str, Any]],
                           waiver_timing: dict[str, Any],
                           rejected_options: dict[int, str],
                           sequence: dict[str, Any]) -> None:
    if not isinstance(raw, dict):
        _add_move_error(sequence, move_index, "move must be an object")
        return
    kind = str(raw.get("kind") or "").strip()
    if kind not in ("trade_out", "trade_in"):
        _close_trade_group(sequence, team, lines, season)
    if kind == "signing":
        _process_signing(raw, move_index, team, season, lines, sequence)
    elif kind == "trade_out":
        _process_trade_out(con, raw, move_index, team, season, lines,
                           roster, sequence)
    elif kind == "trade_in":
        _process_trade_in(con, raw, move_index, team, season, lines, sequence)
    elif kind == "waive":
        _process_waiver(con, raw, move_index, team, season, roster,
                        waiver_timing, sequence)
    elif kind == "option_decision":
        _process_option(con, raw, move_index, team, season,
                        rejected_options, sequence)
    elif kind == "renounce":
        _process_renounce(raw, move_index, team, sequence)
    else:
        _add_move_error(sequence, move_index, f"unknown move kind '{kind}'")


def _scenario_result(con, team: str, season: str, requested_season: str,
                     pay_before: int, roster: list[dict[str, Any]],
                     lines: dict[str, Any], lines_projected: bool,
                     waiver_timing: dict[str, Any],
                     sequence: dict[str, Any],
                     lines_provenance: dict[str, Any] | None = None) -> dict[str, Any]:
    trace = scenario_trace(pay_before, sequence["moves"], f"{team} committed payroll")
    pay_after = int(trace["pay_after"])
    money_before = _baseline_money_state(sequence, pay_before)
    money_after = _sequence_money_state(sequence)
    team_salary_before = int(money_before["team_salary"])
    team_salary_after = int(money_after["team_salary"])
    cap_room_before = int(lines["cap"]) - team_salary_before
    cap_room_after = int(lines["cap"]) - team_salary_after
    state = apron_state(pay_after, lines)
    if any(row.get("mechanism_selected") == "tmle" and row.get("legal")
           for row in sequence["signing_validations"]):
        sequence["signing_advisory"].append(
            "post-TMLE row A-F cross-move enforcement is incomplete in signing validation v1")
    roster_after = len(roster) + int(sequence["roster_delta"])
    roster_issue_list = roster_issues(roster_after)
    issues = list(roster_issue_list) + list(sequence["issues"])
    illegal_move_indices = sorted(set(sequence["illegal_move_indices"]))
    unvalidated_move_indices = sorted(set(sequence["unvalidated_move_indices"]))
    includes_illegal_moves = bool(illegal_move_indices)
    includes_unvalidated_moves = bool(unvalidated_move_indices)
    hard_cap = _merge_hard_cap_labels(*sequence["active_hard_caps"])
    trigger_events = [dict(event) for event in sequence["hard_cap_trigger_events"]]
    would_be_triggers = [dict(event) for event in trigger_events
                         if event["status"] != "active"]
    state_with_room = {**state, "cap_room": cap_room_after}
    restrictions = cba_restrictions(state_with_room, season)
    state["room_under_apron2"] = state["room_apron2"]
    before_by_name = {normalize_name(row.get("player")): row
                      for row in money_before["details"]}
    cap_hold_details = []
    for row in money_after["details"]:
        before = before_by_name.get(normalize_name(row.get("player"))) or {}
        cap_hold_details.append({
            **row,
            "included_in_team_salary_before": before.get("included_in_team_salary", False),
            "included_amount_before": before.get("included_amount", 0),
            "included_in_team_salary_after": row.get("included_in_team_salary", False),
            "included_amount_after": row.get("included_amount", 0)})
    return {"ok": True, "team": team, "season": season,
            "salary_basis": payroll_proxy_meta()["salary_basis"],
            "ats_exact": False,
            "steps": trace["steps"], "pay_after": pay_after,
            "pay_before": int(pay_before),
            "team_salary_before": team_salary_before,
            "team_salary_after": team_salary_after,
            "cap_room_before": cap_room_before,
            "cap_room_after": cap_room_after,
            "team_salary_unit": "usd_dollars",
            "cap_room_unit": "usd_dollars",
            "cap_holds_before": int(money_before["cap_holds"]),
            "cap_holds_after": int(money_after["cap_holds"]),
            "cap_hold_money_unit": "usd_dollars",
            "roster_charges_before": int(money_before["roster_charges"]),
            "roster_charges_after": int(money_after["roster_charges"]),
            "roster_charge_money_unit": "usd_dollars",
            "cap_hold_details": cap_hold_details,
            "cap_hold_events": [dict(event) for event in sequence["cap_hold_events"]],
            "state": state,
            "lines": lines, "lines_projected": lines_projected,
            "lines_provenance": lines_provenance or {},
            "restrictions": restrictions,
            "roster_before": len(roster), "roster_after": roster_after,
            "roster_issues": roster_issue_list,
            "includes_illegal_moves": includes_illegal_moves,
            "illegal_move_indices": illegal_move_indices,
            "includes_unvalidated_moves": includes_unvalidated_moves,
            "unvalidated_move_indices": unvalidated_move_indices,
            "hard_cap": hard_cap,
            "active_hard_caps": list(sequence["active_hard_caps"]),
            "hard_cap_triggers": trigger_events,
            "would_be_hard_cap_triggers": would_be_triggers,
            "issues": issues,
            "errors": sequence["errors"],
            "matching": sequence["matching"],
            "signing_validations": sequence["signing_validations"],
            "signing_exception_state": sequence["exception_state"],
            "blocking_issues": sequence["signing_blocking"],
            "advisory_issues": sequence["signing_advisory"],
            "meta": {"source": _payroll_source(con), "salary_date": _salary_date(con),
                     "requested_season": requested_season,
                     "evaluation_date": (sequence.get("evaluation_day").isoformat()
                                          if sequence.get("evaluation_day") else None),
                     "transition_tpe_active": transition_tpe_active(
                         season, sequence.get("evaluation_day")),
                     "signing_validation_version": SIGNING_VALIDATION_VERSION,
                     "signing_proxy_disclosure": SIGNING_PROXY_DISCLOSURE,
                     "hard_cap_state_basis": "caller-order scenario sequence",
                     "cap_hold_derivation": sequence.get("cap_hold_meta") or {},
                     "cap_hold_lifecycle": "the evaluator tracks one in-scenario free-agency instance chronologically: renunciation is permanent for that instance, signing an active hold extinguishes it once, and re-signing after renunciation emits no extinction event",
                     "illegal_move_state_disclosure": "payroll, roster, cap-hold, team-salary, and cap-room state chronologically applies syntactically valid moves even when validation rejects them as illegal, cannot establish their legality, or a trade is prohibited; includes_illegal_moves/illegal_move_indices and includes_unvalidated_moves/unvalidated_move_indices disclose that state contamination, while input errors are rejected before mutation",
                     "sign_and_trade_scope": "a signing followed by trade_out of that player in the same scenario is explicitly rejected as unsupported sign-and-trade sequencing; atomic sign-and-trade, BYC, and coupled hard-cap treatment are outside validation v1",
                     "team_salary_note": "team_salary and cap_room include active cap holds plus dynamic incomplete-roster charges; pay_before/pay_after remain committed payroll proxies used for tax/apron comparisons",
                     "roster_charge_note": "positive included cap holds count as occupied roster spots; renouncing or signing a hold opens a spot and increases the incomplete-roster charge, while a contract-ending option decision can activate its disclosed potential hold",
                     "roster_charge_minimum_source": sequence["charge_inputs"].get("minimum_source"),
                     **payroll_proxy_meta(),
                     **({"waiver_basis": WAIVER_BASIS,
                         "waiver_timing": waiver_timing}
                        if any(move.get("kind") == "waive" for move in sequence["moves"]) else {})}}


def evaluate_cap_scenario(con, payload: dict[str, Any]) -> dict[str, Any]:
    team = str(payload.get("team") or "").strip().upper()
    requested_season = str(payload.get("season") or "").strip() or "2026-27"
    moves_in = payload.get("moves")
    if not team:
        return {"ok": False, "error": "team needed"}
    if not isinstance(moves_in, list) or not moves_in:
        return {"ok": False, "error": "moves must be a non-empty list"}
    season, rejected_options = _scenario_season(requested_season, moves_in)
    waiver_timing, waiver_timing_error = resolve_waiver_timing(
        payload.get("waiver_date"), season)
    if waiver_timing_error:
        return {"ok": False, "error": waiver_timing_error}
    evaluation_day, evaluation_error = parse_league_evaluation_date(
        payload.get("evaluation_date"))
    if evaluation_error:
        return {"ok": False, "error": evaluation_error}
    lines_res = cap_lines_for_season(con, season)
    if not lines_res["ok"]:
        return {"ok": False, "error": lines_res["error"],
                "reason": "cap_lines_unavailable"}
    lines = lines_res["lines"]
    lines_projected = bool(lines_res["projected"])
    try:
        pay_before, roster, _dead = _payroll(team, con, season)
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:200]}
    hold_payload = _cap_hold_payload(con, team, season)
    charge_inputs = _cap_room_charge_inputs(con, team, season)
    initial_errors: list[dict[str, str]] = [
        {"move": str(i), "error": error}
        for i, error in sorted(rejected_options.items())]
    sequence = _initial_sequence_state(
        payload, pay_before, initial_errors,
        list(hold_payload.get("rows") or []), charge_inputs, roster)
    sequence["evaluation_day"] = evaluation_day
    sequence["cap_hold_meta"] = hold_payload.get("meta") or {}
    sequence["exception_amounts"] = exception_amounts_for_season(con, season)
    for move_index, raw in enumerate(moves_in):
        _process_scenario_move(
            con, raw, move_index, team, season, lines, roster,
            waiver_timing, rejected_options, sequence)
    _close_trade_group(sequence, team, lines, season)
    return _scenario_result(
        con, team, season, requested_season, pay_before, roster,
        lines, lines_projected, waiver_timing, sequence,
        lines_provenance={"source": lines_res["source"],
                          "exact": lines_res["exact"],
                          "approximation_basis": lines_res["approximation_basis"]})
