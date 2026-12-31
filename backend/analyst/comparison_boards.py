import json
import math
from typing import Any

import duckdb

from shared import store


PLAYER_ROWS = [
    {"key": "gp", "label": "Games", "unit": "games", "format": "integer", "higher_is_better": True},
    {"key": "min", "label": "Minutes per game", "unit": "minutes", "format": "decimal1", "higher_is_better": True},
    {"key": "pts", "label": "Points per game", "unit": "points", "format": "decimal1", "higher_is_better": True},
    {"key": "reb", "label": "Rebounds per game", "unit": "rebounds", "format": "decimal1", "higher_is_better": True},
    {"key": "ast", "label": "Assists per game", "unit": "assists", "format": "decimal1", "higher_is_better": True},
    {"key": "ts_pct", "label": "True shooting", "unit": "percentage", "format": "percent", "higher_is_better": True},
    {"key": "usg_pct", "label": "Usage rate", "unit": "percentage", "format": "percent", "higher_is_better": None},
    {"key": "net_rating", "label": "Net rating", "unit": "points per 100 possessions", "format": "signed1", "higher_is_better": True},
]

LINEUP_ROWS = [
    {"key": "gp", "label": "Games", "unit": "games", "format": "integer", "higher_is_better": True},
    {"key": "min", "label": "Minutes", "unit": "minutes", "format": "decimal0", "higher_is_better": True},
    {"key": "poss", "label": "Possessions", "unit": "possessions", "format": "integer", "higher_is_better": True},
    {"key": "off_rating", "label": "Offensive rating", "unit": "points per 100 possessions", "format": "decimal1", "higher_is_better": True},
    {"key": "def_rating", "label": "Defensive rating", "unit": "points per 100 possessions", "format": "decimal1", "higher_is_better": False},
    {"key": "net_rating", "label": "Net rating", "unit": "points per 100 possessions", "format": "signed1", "higher_is_better": True},
    {"key": "ts_pct", "label": "True shooting", "unit": "percentage", "format": "percent", "higher_is_better": True},
    {"key": "pace", "label": "Pace", "unit": "possessions per 48 minutes", "format": "decimal2", "higher_is_better": None},
]

TRADE_ROWS = [
    {"key": "legal", "label": "Legality", "unit": "status", "format": "text", "higher_is_better": None},
    {"key": "teams", "label": "Teams", "unit": "teams", "format": "integer", "higher_is_better": None},
    {"key": "players", "label": "Named players", "unit": "players", "format": "integer", "higher_is_better": None},
    {"key": "picks", "label": "Picks", "unit": "picks", "format": "integer", "higher_is_better": None},
    {"key": "incoming_max", "label": "Largest incoming salary", "unit": "usd", "format": "money", "higher_is_better": None},
    {"key": "outgoing_max", "label": "Largest outgoing salary", "unit": "usd", "format": "money", "higher_is_better": None},
    {"key": "hard_caps", "label": "Hard-cap consequences", "unit": "teams", "format": "integer", "higher_is_better": False},
    {"key": "summary", "label": "Construction", "unit": "description", "format": "text", "higher_is_better": None},
]

LINEUP_SQL = """
SELECT DISTINCT group_id, group_name, team_abbreviation, gp, min, poss,
       off_rating, def_rating, net_rating, ts_pct, pace, reb_pct,
       _source, _fetched_at
FROM silver_hist_lineups
WHERE season = ? AND season_type = 'regular-season' AND measure_type = 'advanced'
"""


def season_start_year(season: str) -> int | None:
    if not isinstance(season, str):
        return None
    try:
        if len(season) == 7 and season[4] == "-":
            return int(season[:4])
        if len(season) == 4:
            return int(season)
    except ValueError:
        return None
    return None


def season_end_year(season: str) -> int | None:
    start = season_start_year(season)
    return start + 1 if start is not None and isinstance(season, str) and len(season) == 7 else start


def finite(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value):
        return None
    return value


def cell(value: Any, provenance: dict, reason: str | None = None) -> dict:
    value = finite(value)
    if value is None and reason is None:
        reason = "missing_value"
    result = {"value": value, "provenance": provenance}
    if reason:
        result["reason"] = reason
    return result


def text_cell(value: str | None, provenance: dict, reason: str | None = None) -> dict:
    result = {"value": value, "provenance": provenance}
    if value is None or reason:
        result["reason"] = reason or "missing_value"
    return result


def player_row(con, player_id: int, season: str) -> tuple[dict | None, str, list]:
    if not isinstance(season, str) or not season:
        return None, "", []
    sql = 'SELECT * FROM silver_hist_player_seasons WHERE player_id = ? AND _season = ?'
    rows = con.execute(sql, [player_id, season]).fetchall()
    columns = [column[0] for column in con.description]
    matches = [dict(zip(columns, row)) for row in rows]
    if len(matches) == 1:
        return matches[0], sql, [player_id, season]
    current_sql = """
SELECT p.PLAYER_ID AS player_id, p.PLAYER AS player_name, p.TEAM AS team_abbreviation,
       p.GP AS gp, p.MPG AS min, p.PPG AS pts, p.RPG AS reb, p.APG AS ast,
       a.TS_PCT AS ts_pct, a.USG_PCT AS usg_pct, a.NET_RATING AS net_rating,
       p._source AS base_source, p._fetched_at AS base_fetched_at,
       a._source AS advanced_source, a._fetched_at AS advanced_fetched_at
FROM silver_player_season p
LEFT JOIN silver_advanced a
  ON a.PLAYER_ID = p.PLAYER_ID AND a._season = p._season
WHERE p.PLAYER_ID = ? AND p._season = ?
"""
    try:
        rows = con.execute(current_sql, [player_id, season]).fetchall()
    except duckdb.Error:
        rows = []
    columns = [column[0] for column in con.description] if rows else []
    matches = [dict(zip(columns, row)) for row in rows]
    if len(matches) != 1:
        return None, current_sql if not rows else sql, [player_id, season]
    matches[0]["_current_snapshot"] = True
    return matches[0], current_sql, [player_id, season]


def player_entity(con, entity: dict, default_season: str) -> dict:
    player_id = entity.get("player_id")
    season = entity.get("season") or default_season
    provenance_base = {"table": "silver_hist_player_seasons", "season": season}
    try:
        pid = int(player_id)
    except (TypeError, ValueError):
        pid = 0
    row, sql, params = player_row(con, pid, season) if pid > 0 else (None, "", [])
    provenance_base.update({"sql": sql, "params": params})
    if row and row.get("_current_snapshot"):
        counting_source = {"table": "silver_player_season", "source": row.get("base_source"), "fetched_at": row.get("base_fetched_at")}
        advanced_source = {"table": "silver_advanced", "source": row.get("advanced_source"), "fetched_at": row.get("advanced_fetched_at")}
        metric_sources = {key: counting_source for key in ("gp", "min", "pts", "reb", "ast")}
        metric_sources.update({key: advanced_source for key in ("ts_pct", "usg_pct", "net_rating")})
    elif row:
        historical_source = {"table": "silver_hist_player_seasons", "source": row.get("_source"), "fetched_at": row.get("_fetched_at")}
        metric_sources = {metric["key"]: historical_source for metric in PLAYER_ROWS}
    else:
        metric_sources = {}
    cells = {}
    for metric in PLAYER_ROWS:
        key = metric["key"]
        provenance = {**provenance_base, **metric_sources.get(key, {}), "column": key}
        cells[key] = cell(row.get(key) if row else None, provenance, None if row else "no_player_season_row")
    label = entity.get("label") or (row or {}).get("player_name") or f"Player {pid or 'unknown'}"
    meta = {"team": (row or {}).get("team_abbreviation"), "season": season}
    if not row:
        meta["warning"] = "No player season row is available for this season."
    return {"id": entity["id"], "kind": "player", "label": label, "meta": meta, "cells": cells}


def lineup_row(con, group_id: str, season: str) -> tuple[dict | None, str, list]:
    year = season_end_year(season)
    if year is None:
        return None, "", []
    sql = LINEUP_SQL + " AND group_id = ?"
    rows = con.execute(sql, [year, group_id]).fetchall()
    columns = [column[0] for column in con.description]
    matches = [dict(zip(columns, row)) for row in rows]
    if len(matches) != 1:
        return None, sql, [year, group_id]
    return matches[0], sql, [year, group_id]


def lineup_entity(con, entity: dict, default_season: str) -> dict:
    group_id = str(entity.get("group_id") or "")
    season = entity.get("season") or default_season
    row, sql, params = lineup_row(con, group_id, season)
    provenance_base = {"table": "silver_hist_lineups", "season": season, "season_type": "regular-season", "measure_type": "advanced", "sql": sql, "params": params}
    if row:
        provenance_base.update({"source": row.get("_source"), "fetched_at": row.get("_fetched_at")})
    cells = {}
    for metric in LINEUP_ROWS:
        key = metric["key"]
        provenance = {**provenance_base, "column": key}
        cells[key] = cell(row.get(key) if row else None, provenance, None if row else "no_lineup_row")
    label = entity.get("label") or (row or {}).get("group_name") or "Lineup unavailable"
    meta = {"team": (row or {}).get("team_abbreviation") or entity.get("team"), "season": season}
    if not row:
        meta["warning"] = "No regular-season advanced lineup row is available for this season."
    return {"id": entity["id"], "kind": "lineup", "label": label, "meta": meta, "cells": cells}


def player_names(leg: dict) -> list[str]:
    players = leg.get("players")
    if isinstance(players, str):
        return [part.strip() for part in players.replace("+", ",").split(",") if part.strip()]
    if isinstance(players, list):
        return [str(player) for player in players if str(player).strip()]
    return []


def trade_pick_label(pick: dict) -> str:
    label = f"{pick.get('year', '?')} R{pick.get('round', 1)}"
    if pick.get("swap"):
        label += " swap"
    if pick.get("protection"):
        label += f" ({pick['protection']})"
    return label


def trade_entity(entity: dict, default_season: str) -> dict:
    from analyst.direct_data import product_trade_legs

    season = entity.get("season") or default_season
    legs = entity.get("legs") if isinstance(entity.get("legs"), list) else []
    label = entity.get("label") or "Trade construction"
    provenance = {"table": "trade legality engine", "season": season, "captured_in_object": True}
    construction = []
    players = 0
    picks = 0
    for leg in legs:
        if not isinstance(leg, dict):
            continue
        names = player_names(leg)
        players += len(names)
        leg_picks = leg.get("picks") if isinstance(leg.get("picks"), list) else []
        picks += len(leg_picks)
        asset_bits = names + [trade_pick_label(pick) for pick in leg_picks if isinstance(pick, dict)]
        construction.append(f"{leg.get('to', '?')} receives {', '.join(asset_bits) if asset_bits else 'no named assets'} from {leg.get('from', '?')}")
    tpes = entity.get("tpes") or []
    for tpe in tpes:
        if isinstance(tpe, dict) and isinstance(tpe.get("amount"), int):
            construction.append(f"{tpe.get('team', '?')} uses a ${tpe['amount']:,} trade exception")
    try:
        evaluation = product_trade_legs.invoke({"legs": json.dumps(legs), "season": season, "tpes": json.dumps(tpes)})
    except Exception as error:
        evaluation = {"ok": False, "error": str(error)}
    rows = evaluation.get("rows") if isinstance(evaluation, dict) and isinstance(evaluation.get("rows"), list) else []
    legal = evaluation.get("legal") if rows and evaluation.get("ok") is True else None
    incoming = [finite(row.get("incoming")) for row in rows]
    outgoing = [finite(row.get("outgoing")) for row in rows]
    hard_caps = len([row for row in rows if row.get("hard_cap")])
    issues = [str(issue) for key in ("issues", "possible_issues") for issue in evaluation.get(key) or []]
    if not rows and evaluation.get("error"):
        issues.append(str(evaluation["error"]))
    if isinstance(evaluation, dict) and isinstance(evaluation.get("meta"), dict):
        meta = evaluation["meta"]
        provenance = {**provenance, **{key: meta[key] for key in ("source", "rules", "salary_date", "evaluation_date", "salary_basis") if key in meta}}
    cells = {
        "legal": text_cell("Legal" if legal is True else "Not legal" if legal is False else None, provenance,
                           None if isinstance(legal, bool) else "trade_legality_unresolved" if rows else "trade_evaluation_unavailable"),
        "teams": cell(len({leg.get("from") for leg in legs if isinstance(leg, dict)} | {leg.get("to") for leg in legs if isinstance(leg, dict)}), provenance),
        "players": cell(players, provenance),
        "picks": cell(picks, provenance),
        "incoming_max": cell(max((value for value in incoming if value is not None), default=None), provenance, None if rows else "trade_evaluation_unavailable"),
        "outgoing_max": cell(max((value for value in outgoing if value is not None), default=None), provenance, None if rows else "trade_evaluation_unavailable"),
        "hard_caps": cell(hard_caps if rows else None, provenance, None if rows else "trade_evaluation_unavailable"),
        "summary": text_cell("; ".join(construction) or None, provenance),
    }
    if issues:
        cells["legal"]["detail"] = "; ".join(issues[:3])
    meta = {"season": season, "teams": len({leg.get("from") for leg in legs if isinstance(leg, dict)} | {leg.get("to") for leg in legs if isinstance(leg, dict)})}
    if not rows:
        meta["warning"] = "Trade legality evaluation is unavailable."
    return {"id": entity["id"], "kind": "trade", "label": label, "meta": meta, "cells": cells}


def evaluate(payload: dict) -> dict:
    if not isinstance(payload, dict):
        return {"ok": False, "status": 422, "error": "payload must be an object"}
    entity_type = payload.get("entity_type")
    entities = payload.get("entities")
    season = payload.get("season") or "2025-26"
    if entity_type not in {"player", "lineup", "trade"} or not isinstance(entities, list) or not entities:
        return {"ok": False, "status": 422, "error": "comparison board payload invalid"}
    rows = {"player": PLAYER_ROWS, "lineup": LINEUP_ROWS, "trade": TRADE_ROWS}[entity_type]
    output = []
    if entity_type == "trade":
        for entity in entities[:6]:
            if isinstance(entity, dict) and entity.get("kind") == "trade" and entity.get("id"):
                output.append(trade_entity(entity, season))
    else:
        try:
            with store.connect(read_only=True) as con:
                for entity in entities[:6]:
                    if not isinstance(entity, dict) or entity.get("kind") != entity_type or not entity.get("id"):
                        continue
                    output.append(player_entity(con, entity, season) if entity_type == "player" else lineup_entity(con, entity, season))
        except (duckdb.Error, OSError):
            return {"ok": False, "status": 503, "error": "Comparison warehouse unavailable"}
        finally:
            store.warehouse_pool_clear()
    if len(output) != len(entities[:6]):
        return {"ok": False, "status": 422, "error": "entities must match the board entity type"}
    return {"ok": True, "rows": rows, "entities": output}


def search_lineups(query: str = "", season: str = "2025-26", team: str = "", limit: int = 8) -> dict:
    year = season_end_year(season)
    if year is None:
        return {"ok": False, "status": 422, "error": "season invalid"}
    limit = max(1, min(int(limit or 8), 20))
    filters = ["season_type = 'regular-season'", "measure_type = 'advanced'"]
    params: list[Any] = [year]
    if team:
        filters.append("upper(team_abbreviation) = upper(?)")
        params.append(team)
    for token in query.split():
        filters.append("group_name ILIKE ?")
        params.append(f"%{token}%")
    sql = LINEUP_SQL + " AND " + " AND ".join(filters) + " ORDER BY min DESC LIMIT ?"
    try:
        with store.connect(read_only=True) as con:
            cursor = con.execute(sql, [*params, limit])
            columns = [column[0] for column in cursor.description]
            rows = [dict(zip(columns, row)) for row in cursor.fetchall()]
    except (duckdb.Error, OSError):
        return {"ok": False, "status": 503, "error": "Comparison warehouse unavailable"}
    finally:
        store.warehouse_pool_clear()
    return {"ok": True, "rows": rows, "meta": {"table": "silver_hist_lineups", "season": season, "season_type": "regular-season", "measure_type": "advanced", "sql": sql, "params": [*params, limit]}}
