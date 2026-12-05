import datetime as _dt
import math
import re
from typing import Any

from langchain_core.tools import tool

from .. import store
from ._core import coerce_player_id
from .league._helpers import _warehouse_tables

GAME_STAT_COLUMNS = {
    "points": ("points", "min_points"),
    "rebounds": ("reboundsTotal", "min_rebounds"),
    "assists": ("assists", "min_assists"),
    "steals": ("steals", "min_steals"),
    "blocks": ("blocks", "min_blocks"),
    "threes": ("threePointersMade", "min_threes"),
    "plus_minus": ("plusMinusPoints", "min_plus_minus"),
}

OUTPUT_COLUMNS = [
    "date", "season", "season_type", "player", "player_id", "team", "game_id",
    "matchup", "wl", "minutes", "pts", "reb", "ast", "stl", "blk", "fg3m",
    "plus_minus",
]

SEASON_OUTPUT_COLUMNS = [
    "season", "player", "player_id", "teams", "gp", "pts", "reb", "ast", "stl",
    "blk", "fg3m", "plus_minus",
]


def _finite(value: object, name: str, minimum: float = 0.0) -> float | None:
    if value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number, got {value!r}")
    if not math.isfinite(out):
        raise ValueError(f"{name} must be finite")
    if out < minimum:
        raise ValueError(f"{name} must be >= {minimum:g}")
    return out


def _iso_date(value: object, name: str) -> _dt.date | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        return _dt.date.fromisoformat(str(value).strip())
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be ISO YYYY-MM-DD, got {value!r}")


def _season_label(value: object, name: str) -> str | None:
    if value is None or str(value).strip() == "":
        return None
    text = str(value).strip()
    match = re.fullmatch(r"(\d{4})(?:-(\d{2}))?", text)
    if not match:
        raise ValueError(f"{name} must look like 2020-21, got {value!r}")
    start = int(match.group(1))
    end = int(match.group(2)) if match.group(2) is not None else (start + 1) % 100
    if end != (start + 1) % 100:
        raise ValueError(f"{name} must be a consecutive season like 2020-21, got {value!r}")
    return f"{start}-{end:02d}"


def _date_key(day: _dt.date) -> int:
    return day.year * 10000 + day.month * 100 + day.day


def _scope_clause(season_type: str) -> str:
    scope = str(season_type or "regular-season").strip().lower()
    if scope in ("regular", "regular-season", "regular season"):
        return "substr(b.GAME_ID, 1, 3) = '002'"
    if scope in ("playoffs", "playoff"):
        return "substr(b.GAME_ID, 1, 3) = '004'"
    if scope in ("all", "both"):
        return "substr(b.GAME_ID, 1, 3) in ('002', '004')"
    raise ValueError("season_type must be regular-season, playoffs, or all")


def _season_type_output(scope: str) -> str:
    text = str(scope or "regular-season").strip().lower()
    if text in ("regular", "regular season"):
        return "regular-season"
    if text == "playoff":
        return "playoffs"
    return text


def _base_sql() -> str:
    return """
WITH hist_dates AS (
    SELECT game_id, team_id,
           min(CAST(try_strptime(game_date, '%Y-%m-%d') AS DATE)) AS event_date,
           min(matchup) AS matchup,
           min(wl) AS wl
    FROM silver_hist_gamelogs
    GROUP BY game_id, team_id
), team_dates AS (
    SELECT Game_ID, Team_ID,
           min(CAST(try_strptime(GAME_DATE, '%b %d, %Y') AS DATE)) AS event_date,
           min(MATCHUP) AS matchup,
           min(WL) AS wl
    FROM silver_team_games
    GROUP BY Game_ID, Team_ID
), base AS (
    SELECT
        coalesce(h.event_date, t.event_date) AS event_date,
        b._season AS season,
        CASE WHEN substr(b.GAME_ID, 1, 3) = '004' THEN 'playoffs' ELSE 'regular-season' END AS season_type,
        nullif(trim(coalesce(b.firstName, '') || ' ' || coalesce(b.familyName, '')), '') AS player,
        b.PLAYER_ID AS player_id,
        b.teamTricode AS team,
        b.GAME_ID AS game_id,
        coalesce(h.matchup, t.matchup) AS matchup,
        upper(coalesce(h.wl, t.wl, '')) AS wl,
        b.minutes AS minutes,
        b.points AS pts,
        b.reboundsTotal AS reb,
        b.assists AS ast,
        b.steals AS stl,
        b.blocks AS blk,
        b.threePointersMade AS fg3m,
        b.plusMinusPoints AS plus_minus
    FROM silver_boxscores b
    LEFT JOIN hist_dates h ON b.GAME_ID = h.game_id AND b.TEAM_ID = h.team_id
    LEFT JOIN team_dates t ON b.GAME_ID = t.Game_ID AND b.TEAM_ID = t.Team_ID
    WHERE {scope_clause}
      AND nullif(b.minutes, '') IS NOT NULL
)
"""


def _date_filters(start_date: _dt.date | None, end_date: _dt.date | None) -> tuple[list[str], list[object]]:
    clauses: list[str] = []
    params: list[object] = []
    if start_date is not None:
        key = _date_key(start_date)
        clauses.append("""(
            (event_date IS NOT NULL AND event_date >= ?)
            OR (event_date IS NULL AND CAST(substr(season, 1, 4) AS INTEGER) * 10000 + 1001 >= ?)
        )""")
        params.extend([start_date, key])
    if end_date is not None:
        key = _date_key(end_date)
        clauses.append("""(
            (event_date IS NOT NULL AND event_date <= ?)
            OR (event_date IS NULL AND (CAST(substr(season, 1, 4) AS INTEGER) + 1) * 10000 + 630 <= ?)
        )""")
        params.extend([end_date, key])
    return clauses, params


def _thresholds(values: dict[str, object]) -> dict[str, float]:
    out: dict[str, float] = {}
    for stat, (_, input_name) in GAME_STAT_COLUMNS.items():
        minimum = -1000.0 if stat == "plus_minus" else 0.0
        value = _finite(values.get(input_name), input_name, minimum)
        if value is not None:
            out[stat] = value
    if not out:
        raise ValueError("provide at least one stat threshold, such as min_points=40")
    return out


def _game_where(values: dict[str, object], thresholds: dict[str, float], pid: int | None, include_stats: bool = True) -> tuple[str, list[object]]:
    clauses: list[str] = []
    params: list[object] = []
    start_date = _iso_date(values.get("start_date"), "start_date")
    end_date = _iso_date(values.get("end_date"), "end_date")
    if start_date and end_date and start_date > end_date:
        raise ValueError("start_date must be on or before end_date")
    date_clauses, date_params = _date_filters(start_date, end_date)
    clauses.extend(date_clauses)
    params.extend(date_params)
    start_season = _season_label(values.get("start_season"), "start_season")
    end_season = _season_label(values.get("end_season"), "end_season")
    if start_season and end_season and start_season > end_season:
        raise ValueError("start_season must be before or equal to end_season")
    if start_season:
        clauses.append("season >= ?")
        params.append(start_season)
    if end_season:
        clauses.append("season <= ?")
        params.append(end_season)
    if pid is not None:
        clauses.append("player_id = ?")
        params.append(pid)
    for stat, value in (thresholds.items() if include_stats else []):
        column, _ = GAME_STAT_COLUMNS[stat]
        output_column = {
            "points": "pts", "rebounds": "reb", "assists": "ast", "steals": "stl",
            "blocks": "blk", "threes": "fg3m", "plus_minus": "plus_minus",
        }[stat]
        clauses.append(f"{output_column} >= ?")
        params.append(value)
    where = " AND ".join(clauses) if clauses else "true"
    return where, params


def _undated_overlap_clause(start_date: _dt.date | None, end_date: _dt.date | None) -> tuple[str, list[object]]:
    season_start = "CAST(substr(season, 1, 4) AS INTEGER) * 10000 + 1001"
    season_end = "(CAST(substr(season, 1, 4) AS INTEGER) + 1) * 10000 + 630"
    clauses: list[str] = []
    params: list[object] = []
    if start_date is not None:
        key = _date_key(start_date)
        clauses.append(f"({season_end} >= ? AND {season_start} < ?)")
        params.extend([key, key])
    if end_date is not None:
        key = _date_key(end_date)
        clauses.append(f"({season_start} <= ? AND {season_end} > ?)")
        params.extend([key, key])
    if not clauses:
        return "", []
    return "(" + " OR ".join(clauses) + ")", params


def _season_filter_meta(start_date: _dt.date | None, end_date: _dt.date | None, start_season: str | None, end_season: str | None) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if start_date:
        out["start_date"] = start_date.isoformat()
    if end_date:
        out["end_date"] = end_date.isoformat()
    if start_season:
        out["start_season"] = start_season
    if end_season:
        out["end_season"] = end_season
    return out


def _coverage_meta(con: Any) -> dict[str, Any]:
    row = con.execute(
        "SELECT min(_season), max(_season), count(*), count(distinct GAME_ID) FROM silver_boxscores WHERE substr(GAME_ID, 1, 3) in ('002', '004')"
    ).fetchone()
    return {
        "source_tables": ["silver_boxscores", "silver_hist_gamelogs", "silver_team_games"],
        "season_coverage": [row[0], row[1]],
        "boxscore_rows_scanned": row[2],
        "games_in_boxscore_source": row[3],
        "grain": "one row per player-game",
        "units": "counting stats per game unless mode is season, where values are per-game arithmetic means",
        "birthdate_coverage": "silver_player_bio is absent in this warehouse; exact game-age and youngest-player claims are unsupported",
    }


def _err(name: str, message: str) -> dict[str, Any]:
    return {"tool": name, "ok": False, "rows": [], "columns": OUTPUT_COLUMNS, "error": message}


def _max_events(value: object) -> int:
    try:
        return max(1, min(int(value), 5000))
    except (TypeError, ValueError):
        return 1000


@tool(description="""Enumerate exact player rarity and record events league-wide from warehouse box scores.

mode: 'game' returns every player-game crossing ALL supplied stat floors; 'season' aggregates the same played-game rows and returns every player-season whose per-game means cross all floors. Threshold inputs are min_points, min_rebounds, min_assists, min_steals, min_blocks, min_threes, and min_plus_minus; at least one is required and positive floors use inclusive >= comparisons. Era filters are inclusive start_date/end_date (ISO YYYY-MM-DD) or start_season/end_season ('YYYY-YY'); use start_date=2020-01-01 for 'since 2020'. season_type is regular-season, playoffs, or all. player optionally narrows to one player. min_games applies only to mode='season'. max_events is a completeness guard, not truncation: if matches exceed it the tool errors instead of silently returning a partial list. If undated source rows overlap an exact date boundary and make completeness impossible to prove, the tool errors rather than guessing. Output rows include every matched event with date, player, team, game id, matchup, result, and the full core box-score line. Warehouse player box scores cover 2015-16 forward in this runtime; exact game-age/youngest-player claims are unsupported because silver_player_bio/birthdates are absent.""")
def get_rarity_events(
    mode: str = "game",
    player: str | None = None,
    min_points: float | None = None,
    min_rebounds: float | None = None,
    min_assists: float | None = None,
    min_steals: float | None = None,
    min_blocks: float | None = None,
    min_threes: float | None = None,
    min_plus_minus: float | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
    start_season: str | None = None,
    end_season: str | None = None,
    season_type: str = "regular-season",
    min_games: int = 1,
    max_events: int = 1000,
) -> dict[str, Any]:
    name = "get_rarity_events"
    try:
        mode_key = str(mode or "game").strip().lower()
        if mode_key not in ("game", "season"):
            raise ValueError("mode must be 'game' or 'season'")
        values = {
            "min_points": min_points, "min_rebounds": min_rebounds,
            "min_assists": min_assists, "min_steals": min_steals,
            "min_blocks": min_blocks, "min_threes": min_threes,
            "min_plus_minus": min_plus_minus,
            "start_date": start_date, "end_date": end_date,
            "start_season": start_season, "end_season": end_season,
        }
        thresholds = _thresholds(values)
        pid: int | None = None
        if player is not None and str(player).strip():
            try:
                pid = coerce_player_id(player)
            except Exception as exc:
                return _err(name, f"could not resolve player {player!r}: {exc}")
        scope_clause = _scope_clause(season_type)
        scope_out = _season_type_output(season_type)
        cap = _max_events(max_events)
        where, params = _game_where(values, thresholds, pid, include_stats=mode_key == "game")
        start = _iso_date(start_date, "start_date")
        end = _iso_date(end_date, "end_date")
        start_season_clean = _season_label(start_season, "start_season")
        end_season_clean = _season_label(end_season, "end_season")
        min_games_value = max(1, min(int(min_games or 1), 82))
        con = store.connect(read_only=True)
        try:
            tables = _warehouse_tables(con)
            missing = [table for table in ("silver_boxscores", "silver_hist_gamelogs", "silver_team_games") if table not in tables]
            if missing:
                return _err(name, f"missing required warehouse table(s): {', '.join(missing)}")
            coverage = _coverage_meta(con)
            base = _base_sql().format(scope_clause=scope_clause)
            if mode_key == "game":
                sql = base + f"""
SELECT date(event_date) AS date, season, season_type, player, player_id, team, game_id,
       matchup, wl, minutes, pts, reb, ast, stl, blk, fg3m, plus_minus
FROM base
WHERE {where}
ORDER BY event_date, player, game_id
"""
                fetched = con.execute(sql, params).fetchall()
                rows = [dict(zip(OUTPUT_COLUMNS, row)) for row in fetched]
                overlap_clause, overlap_params = _undated_overlap_clause(start, end)
                if overlap_clause:
                    undated_values = dict(values)
                    undated_values["start_date"] = None
                    undated_values["end_date"] = None
                    undated_where, undated_params = _game_where(undated_values, thresholds, pid, include_stats=True)
                    ambiguity_sql = base + f"""
SELECT count(*)
FROM base
WHERE {undated_where} AND event_date IS NULL AND {overlap_clause}
"""
                    ambiguous = int(con.execute(ambiguity_sql, [*undated_params, *overlap_params]).fetchone()[0])
                    if ambiguous:
                        return {
                            "tool": name, "ok": False, "rows": [], "columns": OUTPUT_COLUMNS,
                            "error": f"exact era completeness is unavailable: {ambiguous} undated player-game row(s) match the non-date scope and overlap the requested date boundary. Use season filters or a broader era; no partial rows were returned.",
                            "meta": {"complete": False, "truncated": False, "undated_boundary_candidates": ambiguous, **coverage},
                        }
                if len(rows) > cap:
                    return {
                        "tool": name, "ok": False, "rows": [], "columns": OUTPUT_COLUMNS,
                        "error": f"{len(rows)} events match, above max_events={cap}; narrow the era/stat scope or raise max_events. No partial rows were returned.",
                        "meta": {"total_matches": len(rows), "complete": False, **coverage},
                    }
                threshold_text = " AND ".join(f"{key.replace('_', ' ')} >= {value:g}" for key, value in thresholds.items())
                meta = {
                    "mode": mode_key,
                    "season_type": scope_out,
                    "thresholds": thresholds,
                    "threshold_text": threshold_text,
                    "era": _season_filter_meta(start, end, start_season_clean, end_season_clean),
                    "total_matches": len(rows),
                    "complete": True,
                    "truncated": False,
                    "undated_events": sum(1 for row in rows if row.get("date") is None),
                    **coverage,
                }
                return {"tool": name, "ok": True, "rows": rows, "columns": OUTPUT_COLUMNS, "meta": meta}
            overlap_clause, overlap_params = _undated_overlap_clause(start, end)
            if overlap_clause:
                undated_values = dict(values)
                undated_values["start_date"] = None
                undated_values["end_date"] = None
                undated_where, undated_params = _game_where(undated_values, thresholds, pid, include_stats=False)
                ambiguity_sql = base + f"""
SELECT count(*)
FROM base
WHERE {undated_where} AND event_date IS NULL AND {overlap_clause}
"""
                ambiguous = int(con.execute(ambiguity_sql, [*undated_params, *overlap_params]).fetchone()[0])
                if ambiguous:
                    return {
                        "tool": name, "ok": False, "rows": [], "columns": SEASON_OUTPUT_COLUMNS,
                        "error": f"exact season-average completeness is unavailable: {ambiguous} undated played-game row(s) overlap the requested date boundary and could change the averages. Use season filters instead of exact dates; no partial rows were returned.",
                        "meta": {"complete": False, "truncated": False, "undated_boundary_candidates": ambiguous, **coverage},
                    }
            avg_map = {
                "points": "pts", "rebounds": "reb", "assists": "ast", "steals": "stl",
                "blocks": "blk", "threes": "fg3m", "plus_minus": "plus_minus",
            }
            having: list[str] = ["count(*) >= ?"]
            having_params: list[object] = [min_games_value]
            for stat, value in thresholds.items():
                having.append(f"avg({avg_map[stat]}) >= ?")
                having_params.append(value)
            sql = base + f"""
SELECT season, player, player_id, string_agg(DISTINCT team, '/') AS teams,
       count(*) AS gp, avg(pts) AS pts, avg(reb) AS reb, avg(ast) AS ast,
       avg(stl) AS stl, avg(blk) AS blk, avg(fg3m) AS fg3m,
       avg(plus_minus) AS plus_minus
FROM base
WHERE {where}
GROUP BY season, player, player_id
HAVING {' AND '.join(having)}
ORDER BY season DESC, player
"""
            fetched = con.execute(sql, [*params, *having_params]).fetchall()
            rows = [dict(zip(SEASON_OUTPUT_COLUMNS, row)) for row in fetched]
            if len(rows) > cap:
                return {
                    "tool": name, "ok": False, "rows": [], "columns": SEASON_OUTPUT_COLUMNS,
                    "error": f"{len(rows)} player-seasons match, above max_events={cap}; narrow the era/stat scope or raise max_events. No partial rows were returned.",
                    "meta": {"total_matches": len(rows), "complete": False, **coverage},
                }
            threshold_text = " AND ".join(f"{key.replace('_', ' ')} >= {value:g}" for key, value in thresholds.items())
            meta = {
                "mode": mode_key,
                "season_type": scope_out,
                "thresholds": thresholds,
                "threshold_text": threshold_text,
                "era": _season_filter_meta(start, end, start_season_clean, end_season_clean),
                "min_games": min_games_value,
                "total_matches": len(rows),
                "complete": True,
                "truncated": False,
                **coverage,
            }
            return {"tool": name, "ok": True, "rows": rows, "columns": SEASON_OUTPUT_COLUMNS, "meta": meta}
        finally:
            con.close()
    except ValueError as exc:
        return _err(name, str(exc))
    except Exception as exc:
        return _err(name, f"{type(exc).__name__}: {exc}")
