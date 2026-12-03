import re as _re
from typing import Any

from ...contracts import canonical_team_abbr, dead_money_row_predicate, normalize_name, row_kind_column, salary_records
from ..cap_rules import payroll_proxy_meta
from ..cap_sheet import season_column
from .cap_hold_derivation import derive_cap_holds
from ._helpers import declare_money, _warehouse_tables
from .cap_projection_moves import ProjectionMoveProcessor
from .cap_projection_output import render_projection_blocks
from .cap_projection_rules import row_protection_schedule
from .cap_projection_state import CapHoldLifecycleLedger, ContractLedger
from .cba_two_way import (
    merge_dead_rows,
    salary_row_cap_status,
    two_way_state_for_record,
    two_way_states,
)

_SEASON_RE = _re.compile(r"^(\d{4})-(\d{2})$")


def _fmt_money(value: float | int) -> str:
    v = float(value)
    sign = "-" if v < 0 else ""
    return f"{sign}${abs(v) / 1_000_000:.1f}M"


def _shift_season(season: str, years: int) -> str | None:
    m = _SEASON_RE.match(str(season or ""))
    if not m:
        return None
    start = int(m.group(1)) + years
    return f"{start}-{str(start + 1)[-2:]}"


def _horizon_seasons(base_season: str, count: int) -> list[str]:
    seasons = []
    for i in range(count):
        shifted = _shift_season(base_season, i)
        if shifted:
            seasons.append(shifted)
    return seasons


def _salary_column_seasons(con) -> list[str]:
    try:
        cols = [r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()]
    except Exception:
        return []
    seasons = []
    for col in cols:
        m = _re.fullmatch(r"SALARY_(\d{4})_(\d{2})", str(col))
        if m:
            seasons.append(f"{m.group(1)}-{m.group(2)}")
    return sorted(seasons)


def _contract_type_map(con, tables: set[str], season: str) -> dict[str, str]:
    if "silver_cap_players" not in tables:
        return {}
    try:
        rows = con.execute(
            "SELECT PLAYER_NAME, CONTRACT_TYPE, _season FROM silver_cap_players "
            "WHERE _season = ? AND CONTRACT_TYPE IS NOT NULL", [season]).fetchall()
    except Exception:
        try:
            rows = con.execute(
                "SELECT PLAYER_NAME, CONTRACT_TYPE FROM silver_cap_players "
                "WHERE CONTRACT_TYPE IS NOT NULL").fetchall()
            rows = [(row[0], row[1], None) for row in rows]
        except Exception:
            return {}
    out = {}
    for name, contract_type, _row_season in rows:
        if name:
            out[str(name).lower()] = str(contract_type)
    return out


def _player_schedules(con, salary_season: str,
                      seasons: list[str] | None = None) -> dict[str, dict[str, Any]]:
    schedules: dict[str, dict[str, Any]] = {}
    try:
        tables = _warehouse_tables(con)
    except Exception:
        tables = set()
    states = two_way_states(con, salary_season, tables)
    contract_types = _contract_type_map(con, tables, salary_season)
    classification_seasons = seasons or [salary_season]
    for row in salary_records(con, salary_season=salary_season):
        name = str(row.get("PLAYER_NAME") or "")
        if not name:
            continue
        salary_by_season: dict[str, int] = {}
        options: dict[str, str] = {}
        for col, value in row.items():
            m = _re.fullmatch(r"SALARY_(\d{4})_(\d{2})", str(col))
            if m and value is not None:
                salary_by_season[f"{m.group(1)}-{m.group(2)}"] = int(value)
            om = _re.fullmatch(r"OPTION_(\d{4})_(\d{2})", str(col))
            if om and value:
                options[f"{om.group(1)}-{om.group(2)}"] = str(value)
        team = canonical_team_abbr(row.get("TEAM") or "")
        state = two_way_state_for_record(states, name, row.get("PLAYER_ID"))
        status_by_season: dict[str, dict[str, Any]] = {}
        for label in classification_seasons:
            evidence = dict(row)
            evidence["salary"] = row.get(season_column(label))
            if evidence["salary"] is None and str(row.get("_season") or "") == label:
                evidence["salary"] = row.get("SALARY")
            status_by_season[label] = salary_row_cap_status(evidence, state, team, label)
        status = status_by_season.get(salary_season) or salary_row_cap_status(
            row, state, team, salary_season)
        unknown_seasons = [label for label, item in status_by_season.items()
                           if item.get("two_way_classification_unknown")]
        schedules[name.lower()] = {
            "player": name,
            "team": team,
            "salary_by_season": salary_by_season,
            "option_years": options,
            "guaranteed": row.get("GUARANTEED"),
            "cap_status": status,
            "cap_status_by_season": status_by_season,
            "classification_unknown_seasons": unknown_seasons,
            "evidence_season": salary_season,
            "contract_type": contract_types.get(name.lower()),
            "protection_schedule": row_protection_schedule(row),
            "source_row": dict(row),
        }
    return schedules


def _dead_money_rows(con) -> list[dict[str, Any]]:
    try:
        tables = _warehouse_tables(con)
        if "silver_salaries" not in tables:
            return []
        cols = {r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()}
        kind_column = row_kind_column(cols)
        if not kind_column:
            return []
        cur = con.execute(
            "SELECT * FROM silver_salaries WHERE " + dead_money_row_predicate(kind_column))
        names = [d[0] for d in cur.description]
        rows = [dict(zip(names, row)) for row in cur.fetchall()]
        if "_season" not in cols:
            return rows
        latest = con.execute("SELECT MAX(_season) FROM silver_salaries").fetchone()
        if not latest or not latest[0]:
            return rows
        return [row for row in rows
                if str(row.get("_season") or "") == str(latest[0])]
    except Exception:
        return []


def _dead_salary_schedule(row: dict[str, Any]) -> dict[str, int | None]:
    salary_by_season: dict[str, int | None] = {}
    amount_values = [value for col, value in row.items()
                     if _re.fullmatch(r"SALARY_\d{4}_\d{2}", str(col))]
    has_known_amount = any(value is not None for value in amount_values)
    row_season = str(row.get("_season") or "")
    for col, value in row.items():
        match = _re.fullmatch(r"SALARY_(\d{4})_(\d{2})", str(col))
        if not match:
            continue
        label = f"{match.group(1)}-{match.group(2)}"
        if value is not None:
            salary_by_season[label] = int(value)
        elif not has_known_amount and (not row_season or row_season == label):
            salary_by_season[label] = None
    return salary_by_season


def _dead_money_schedules(con, team: str) -> list[dict[str, Any]]:
    team_code = canonical_team_abbr(team)
    schedules = []
    for row in _dead_money_rows(con):
        if canonical_team_abbr(row.get("TEAM") or "") != team_code:
            continue
        item = {"player": str(row.get("PLAYER_NAME") or ""),
                "team": team_code,
                "salary_by_season": _dead_salary_schedule(row)}
        if row.get("PLAYER_ID") is not None:
            item["_player_id"] = row.get("PLAYER_ID")
        schedules.append(item)
    return schedules


def _inferred_dead_schedules(schedules: dict[str, dict[str, Any]], team: str) -> list[dict[str, Any]]:
    team_code = canonical_team_abbr(team)
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, int | None]] = set()
    for entry in schedules.values():
        dead = (entry.get("cap_status") or {}).get("dead_entry")
        if not dead or canonical_team_abbr(dead.get("team")) != team_code:
            continue
        unknown = bool(dead.get("amount_unknown"))
        try:
            amount = None if unknown else int(dead.get("salary") or 0)
        except (TypeError, ValueError):
            continue
        key = (str(dead.get("player") or "").lower(), amount)
        if (not unknown and (amount or 0) <= 0) or key in seen:
            continue
        seen.add(key)
        item = {"player": str(dead.get("player") or entry["player"]),
                "team": team_code,
                "salary_by_season": {str(entry.get("evidence_season")): amount},
                "row_kind": "dead_money",
                "basis": dead.get("basis"),
                "amount_unknown": unknown,
                "inferred": True}
        if dead.get("_player_id") is not None:
            item["_player_id"] = dead.get("_player_id")
        rows.append(item)
    return rows


def _baseline_players(schedules: dict[str, dict[str, Any]], team_code: str,
                      season: str) -> tuple[list[dict[str, Any]], int]:
    players = []
    roster_total = 0
    for entry in schedules.values():
        if entry["team"] != team_code:
            continue
        status = (entry.get("cap_status_by_season") or {}).get(
            season, entry.get("cap_status") or {})
        if not status.get("counts_as_standard", True):
            continue
        salary = entry["salary_by_season"].get(season)
        if salary:
            roster_total += int(salary)
            players.append({"player": entry["player"], "salary": int(salary),
                            "option": entry["option_years"].get(season)})
    return players, roster_total


def _dead_candidate(entry: dict[str, Any], season: str, inferred: bool) -> dict[str, Any] | None:
    if season not in entry["salary_by_season"]:
        return None
    salary = entry["salary_by_season"][season]
    item = {"player": entry["player"],
            "salary": int(salary) if salary is not None else None,
            "team": entry["team"]}
    if inferred:
        item["row_kind"] = "dead_money"
        item["basis"] = entry.get("basis")
    if salary is None or entry.get("amount_unknown"):
        item["amount_unknown"] = True
    if entry.get("_player_id") is not None:
        item["_player_id"] = entry.get("_player_id")
    return item


def _dead_candidates(entries: list[dict[str, Any]], season: str,
                     inferred: bool) -> list[dict[str, Any]]:
    return [item for entry in entries
            if (item := _dead_candidate(entry, season, inferred)) is not None]


def _row_kind_declared(con) -> bool:
    try:
        cols = {r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()}
    except Exception:
        return False
    return row_kind_column(cols) is not None


def _team_baseline(con, team: str, schedules: dict[str, dict[str, Any]], seasons: list[str]) -> dict[str, dict[str, Any]]:
    team_code = canonical_team_abbr(team)
    explicit_dead = _dead_money_schedules(con, team_code)
    inferred_dead = _inferred_dead_schedules(schedules, team_code)
    row_kind_declared = _row_kind_declared(con)
    baseline: dict[str, dict[str, Any]] = {}
    for season in seasons:
        players, roster_total = _baseline_players(schedules, team_code, season)
        explicit_candidates = _dead_candidates(explicit_dead, season, False)
        inferred_candidates = _dead_candidates(inferred_dead, season, True)
        dead_detail = merge_dead_rows(explicit_candidates, inferred_candidates, team_code)
        dead_total = sum(int(row.get("salary") or 0) for row in dead_detail)
        dead_detail.sort(key=lambda row: -int(row.get("salary") or 0))
        dead_unknown = any(bool(row.get("amount_unknown")) for row in dead_detail)
        baseline[season] = {"payroll": roster_total + dead_total,
                            "roster_payroll": roster_total,
                            "dead_money": dead_total,
                            "dead_money_detail": dead_detail,
                            "players": players,
                            "roster_count": len(players),
                            "component_availability": {
                                "committed": True,
                                "roster_payroll": row_kind_declared,
                                "pending_option": True,
                                "dead_money": row_kind_declared and not dead_unknown,
                                "cap_holds": True,
                                "incomplete_roster_charges": False,
                            }}
    return baseline


def _season_start_year(season: str) -> int | None:
    try:
        return int(str(season)[:4])
    except (TypeError, ValueError):
        return None


def _hold_key(row: dict[str, Any]) -> str:
    return normalize_name(row.get("player") or row.get("PLAYER_NAME"))


def _hold_active_in_baseline(row: dict[str, Any]) -> bool:
    dependency = str(row.get("scenario_dependency") or "")
    if dependency == "option_decision_required":
        return False
    if "active_in_baseline" in row:
        return bool(row.get("active_in_baseline"))
    return dependency in ("active_expired_contract", "active_type_unknown")


def _option_dependent_hold(row: dict[str, Any]) -> bool:
    return str(row.get("scenario_dependency") or "") == "option_decision_required"


def _match_hold(rows: list[dict[str, Any]], player: object) -> dict[str, Any] | None:
    wanted = normalize_name(player)
    if not wanted:
        return None
    for row in rows:
        if _hold_key(row) == wanted:
            return row
    return None


def _option_dependency_error(hold: dict[str, Any], declined: set[str], action: str) -> str | None:
    if _option_dependent_hold(hold) and _hold_key(hold) not in declined:
        return (f"{action} {hold.get('player') or hold.get('PLAYER_NAME')} requires a prior option decision decline; "
                "the option salary is still committed")
    return None


def _prior_free_agent_years(con, year: int) -> list[int]:
    try:
        rows = con.execute(
            "SELECT DISTINCT FA_YEAR FROM silver_free_agents WHERE FA_YEAR < ? ORDER BY FA_YEAR DESC",
            [year]).fetchall()
    except Exception:
        return []
    return [int(row[0]) for row in rows if row and row[0] is not None]


def _seed_cap_hold_payload(con, year: int, team: str) -> dict[str, Any]:
    exact = derive_cap_holds(con, year, team)
    if exact.get("rows"):
        return exact
    for prior_year in _prior_free_agent_years(con, year):
        payload = derive_cap_holds(con, prior_year, team)
        if payload.get("rows"):
            return payload
    return exact


def _season_holds(con, team: str, season: str) -> dict[str, Any]:
    year = _season_start_year(season)
    if year is None:
        return {"rows": [], "total": 0, "exactness": "unknown", "source": "invalid season"}
    payload = _seed_cap_hold_payload(con, year, team)
    meta = payload.get("meta") or {}
    rows = payload.get("rows") or []
    active = [row for row in rows if _hold_active_in_baseline(row)]
    inactive = [row for row in rows if not _hold_active_in_baseline(row)]
    total = int(payload.get("active_total") or 0)
    status = str(meta.get("derivation_status") or "unavailable")
    exactness = "estimated" if status == "calculator_derived" else "unvalidated"
    if int(payload.get("unknown_count") or 0) > 0:
        exactness = "partially_unknown"
    return {"rows": active, "inactive_rows": inactive, "all_rows": list(rows),
            "total": total, "exactness": exactness,
            "source": status,
            "unknown_count": int(payload.get("unknown_count") or 0)}




def _projection_horizon(payload: dict[str, Any], base_season: str) -> tuple[list[str], list[str], int]:
    horizon = payload.get("horizon")
    try:
        forward = max(1, min(3, int(horizon))) if horizon is not None else 3
    except (TypeError, ValueError):
        forward = 3
    requested = _horizon_seasons(base_season, forward + 1)
    return requested, [], forward


def _group_moves(moves_in: list[Any], seasons: list[str], base_season: str,
                 errors: list[dict[str, str]]) -> dict[str, list[tuple[int, dict[str, Any]]]]:
    grouped: dict[str, list[tuple[int, dict[str, Any]]]] = {s: [] for s in seasons}
    for index, raw in enumerate(moves_in):
        if not isinstance(raw, dict):
            errors.append({"move": str(index), "error": "move must be an object"})
            continue
        target = str(raw.get("season") or base_season).strip() or base_season
        if target not in grouped:
            errors.append({"move": str(index), "error":
                           f"move targets {target}, outside the projection horizon "
                           f"{seasons[0]}–{seasons[-1]}"})
            continue
        grouped[target].append((index, raw))
    return grouped


def _contract_ledger(schedules: dict[str, dict[str, Any]]) -> ContractLedger:
    contracts = ContractLedger()
    for entry in schedules.values():
        contracts.add_schedule(
            entry["player"], entry["team"], entry["salary_by_season"],
            option_years=entry.get("option_years"),
            guaranteed=entry.get("guaranteed"),
            protection_schedule=entry.get("protection_schedule"),
            player_id=(entry.get("source_row") or {}).get("PLAYER_ID"))
    return contracts


def _hold_seasons(seasons: list[str], holds) -> list[str]:
    return [season for season in seasons
            if holds.start_snapshot(season)["rows"] or holds.end_snapshot(season)["rows"]]


def _projection_disclosures(seasons: list[str], baseline: dict[str, dict[str, Any]],
                            schedules: dict[str, dict[str, Any]], team: str,
                            holds, holds_by_season: dict[str, dict[str, Any]],
                            truncated: list[str]) -> list[str]:
    disclosures = [
        "signings without a stated term project as one-year deals; multi-year signings carry flat annual salary across the term. Raise structure is not modeled",
        "apron and tax comparisons use committed-payroll proxies per the cap-rules derivation contract, not full CBA Apron Team Salary",
    ]
    team_code = canonical_team_abbr(team)
    unknown_two_way = sorted({
        entry["player"] for entry in schedules.values()
        if entry["team"] == team_code
        and set(entry.get("classification_unknown_seasons") or []) & set(seasons)
    })
    if unknown_two_way:
        disclosures.append(
            "two-way formation date is unknown for "
            + ", ".join(unknown_two_way)
            + "; affected salary rows are counted as standard salary in seasons whose two-way status cannot be established")
    dead_seasons = [s for s in seasons if baseline.get(s, {}).get("dead_money")]
    if dead_seasons:
        disclosures.insert(0,
            "payroll is committed payroll including pre-existing dead-money obligations: waived players' "
            "guaranteed money counts against team salary per CBA rules. Each season row carries "
            "the dead-money component separately with per-player detail; "
            "dead money is not a roster player and does not affect roster count")
    active_hold_seasons = _hold_seasons(seasons, holds)
    if active_hold_seasons:
        first = active_hold_seasons[0]
        unknown_total = sum(int(holds.start_snapshot(s).get("unknown_count") or 0)
                            + int(holds.end_snapshot(s).get("unknown_count") or 0)
                            for s in active_hold_seasons)
        hold_source = (holds_by_season.get(first) or {}).get('source', 'unknown')
        hold_source_label = "estimated by the cap calculator" if hold_source == "calculator_derived" else "unvalidated"
        disclosures.append(
            f"cap holds follow the forward lifecycle ledger in {', '.join(active_hold_seasons)} "
            f"({hold_source_label}"
            + (f", {unknown_total} unpriced" if unknown_total else "")
            + "). Unsigned holds persist across league years until signed or renounced; renunciation is permanent for that free-agency instance")
    if holds.re_free_agency_events:
        disclosures.append(
            "scenario contracts that end inside the horizon create a new free-agency hold in the following season "
            "unless the player has another active contract or is renounced; the amount is the disclosed flat-salary "
            "proxy from the lifecycle ledger, not a fresh rights-aware CBA derivation")
    disclosures.append(
        "exception usage reflects scenario moves only. League-wide exception consumption "
        "is not derivable from seeded transaction data; the room exception's cap-room-first "
        "ordering and the bae consecutive-year rule are disclosed, not enforced")
    disclosures.append("incomplete-roster minimum charges are not yet projected; the cap sheet includes them for the current season")
    if truncated:
        disclosures.append(f"seasons beyond warehouse salary coverage are excluded: {', '.join(truncated)}")
    return [d for d in disclosures if d]


def project_cap_scenario(con, payload: dict[str, Any]) -> dict[str, Any]:
    team = str(payload.get("team") or "").strip().upper()
    base_season = str(payload.get("season") or "").strip() or "2026-27"
    moves_in = payload.get("moves")
    tpes_in = payload.get("tpes") or []
    if not team:
        return {"ok": False, "error": "team needed"}
    if not isinstance(moves_in, list):
        return {"ok": False, "error": "moves must be a list"}
    payload_waiver_date = payload.get("waiver_date")
    if payload_waiver_date:
        moves_in = [dict(move, waiver_date=payload_waiver_date)
                    if isinstance(move, dict) and str(move.get("kind") or "") == "waive"
                    and not (move.get("waiver_date") or move.get("date"))
                    else move for move in moves_in]
    requested, _unused, _forward = _projection_horizon(payload, base_season)
    available = set(_salary_column_seasons(con))
    coverage = [s for s in requested if s in available]
    truncated = [s for s in requested if s not in available]
    seasons = coverage or requested[:1]
    schedules = _player_schedules(con, base_season, seasons)
    baseline = _team_baseline(con, team, schedules, seasons)
    holds_by_season = {season: _season_holds(con, team, season) for season in seasons}
    errors: list[dict[str, str]] = []
    warnings: list[str] = []
    moves_by_season = _group_moves(moves_in, seasons, base_season, errors)
    contracts = _contract_ledger(schedules)
    holds = CapHoldLifecycleLedger(seasons, holds_by_season)
    processor = ProjectionMoveProcessor(con, team, seasons, schedules, contracts, holds, warnings)
    preexisting_dead: dict[str, dict[str, Any]] = {}
    for season in seasons:
        for row in (baseline.get(season) or {}).get("dead_money_detail") or []:
            amount = row.get("salary")
            player_key = normalize_name(row.get("player"))
            if not player_key or not isinstance(amount, int) or amount <= 0:
                continue
            record = preexisting_dead.setdefault(
                player_key, {"player": str(row.get("player") or ""),
                             "termination_season": base_season,
                             "allocation": {}})
            record["allocation"][season] = int(amount)
    for player_key, record in preexisting_dead.items():
        allocation = dict(record["allocation"])
        record["original_allocation"] = dict(allocation)
        record["original_end"] = max(allocation or [base_season])
        record["stretched"] = False
        record["stretch_pool_seasons"] = []
        record["stretch_charge_seasons"] = []
        record["direct_charge_seasons"] = sorted(allocation)
        processor.register_waiver_record(player_key, record)
    processor.process(moves_by_season)
    errors.extend(processor.errors)
    season_blocks, render_error = render_projection_blocks(
        con, team, base_season, seasons, baseline, processor, holds,
        holds_by_season, moves_by_season, tpes_in)
    if render_error:
        return {"ok": False, "error": render_error, "reason": "cap_lines_unavailable"}
    disclosures = _projection_disclosures(
        seasons, baseline, schedules, team, holds, holds_by_season, truncated)
    return declare_money({
        "ok": True, "team": team, "base_season": base_season,
        "seasons": season_blocks,
        "errors": errors, "warnings": warnings,
        "disclosures": disclosures,
        "meta": {"horizon_seasons": seasons, "coverage": coverage,
                 "requested_seasons": requested, "truncated_seasons": truncated,
                 "projection_basis": "silver_salaries roster and dead-money contract schedules plus silver_cap_room lines",
                 "cap_lines_by_season": {
                     block["season"]: {
                         "cap_lines_source": block["cap_lines_source"],
                         "cap_lines_exact": block["cap_lines_exact"],
                         "cap_lines_approximation_basis": block["cap_lines_approximation_basis"],
                     }
                     for block in season_blocks
                 },
                 "cap_hold_lifecycle": {
                     "model": "forward_lifecycle_ledger",
                     "re_free_agency_events": [dict(event) for event in holds.re_free_agency_events],
                     "assumption": ("ledger state overrides repeated static free-agent rows; re-free-agency "
                                    "amounts use flat scenario salary as a disclosed proxy"),
                 },
                 **payroll_proxy_meta()},
    }, ["pay_before", "pay_after", "roster_payroll", "dead_money", "cap_room",
        "salary", "delta", "cap_holds", "cap_holds_after", "amount"])
