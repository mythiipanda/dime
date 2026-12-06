
import difflib as _dl
from typing import Any, Union

from langchain_core.tools import tool

from .. import store
from ..contracts import player_name_key_sql as _player_name_key_sql
from .league._helpers import _warehouse_tables

MIN_YEAR, MAX_YEAR = 2015, 2026
MIN_GP = 20

CATEGORIES: dict[str, dict[str, Any]] = {
    "pts": {"column": "pts", "label": "PTS", "decimals": 1},
    "reb": {"column": "reb", "label": "REB", "decimals": 1},
    "ast": {"column": "ast", "label": "AST", "decimals": 1},
    "stl": {"column": "stl", "label": "STL", "decimals": 1},
    "blk": {"column": "blk", "label": "BLK", "decimals": 1},
    "tov": {"column": "tov", "label": "TOV", "decimals": 1},
    "fgm": {"column": "fgm", "label": "FGM", "decimals": 1},
    "fga": {"column": "fga", "label": "FGA", "decimals": 1},
    "fg_pct": {"column": "fg_pct", "label": "FG%", "decimals": 3, "denominator": "fga"},
    "fg3m": {"column": "fg3m", "label": "FG3M", "decimals": 1},
    "fg3a": {"column": "fg3a", "label": "FG3A", "decimals": 1},
    "fg3_pct": {"column": "fg3_pct", "label": "FG3%", "decimals": 3, "denominator": "fg3a"},
    "ftm": {"column": "ftm", "label": "FTM", "decimals": 1},
    "fta": {"column": "fta", "label": "FTA", "decimals": 1},
    "ft_pct": {"column": "ft_pct", "label": "FT%", "decimals": 3, "denominator": "fta"},
    "ts_pct": {"column": "ts_pct", "label": "TS%", "decimals": 3},
    "min": {"column": "min", "label": "MIN", "decimals": 1},
    "raptor": {"column": "RAPTOR_TOTAL", "label": "RAPTOR", "decimals": 2, "raptor_only": True},
}

MODE_ALIASES = {
    "leaders": "leaders",
    "per-season": "leaders",
    "per_season": "leaders",
    "best": "best",
    "single-season": "best",
    "single_season": "best",
    "campaigns": "best",
}

CATEGORY_ALIASES: dict[str, str] = {
    "scoring": "pts", "points": "pts", "point": "pts", "pts": "pts",
    "rebounds": "reb", "rebound": "reb", "boards": "reb", "board": "reb",
    "reb": "reb",
    "assists": "ast", "assist": "ast", "dimes": "ast", "dime": "ast",
    "ast": "ast",
    "steals": "stl", "steal": "stl", "stl": "stl",
    "blocks": "blk", "block": "blk", "blk": "blk",
    "threes": "fg3m", "three": "fg3m", "three_pointers": "fg3m",
    "three_pointer": "fg3m", "fg3m": "fg3m",
    "field_goal_pct": "fg_pct", "fg_percentage": "fg_pct",
    "field_goal_percentage": "fg_pct", "fg_pct": "fg_pct",
    "free_throw_pct": "ft_pct", "ft_percentage": "ft_pct",
    "free_throw_percentage": "ft_pct", "ft_pct": "ft_pct",
    "minutes": "min", "minute": "min", "mins": "min", "min": "min",
}

def season_label(end_year: object) -> str:
    y = int(str(end_year).strip()[:4])
    return f"{y - 1}-{str(y)[-2:]}"

def normalize_category(name: object) -> str | None:
    key = str(name or "").strip().lower().replace("-", "_").replace(" ", "_")
    while "__" in key:
        key = key.replace("__", "_")
    if key in CATEGORIES:
        return key
    return CATEGORY_ALIASES.get(key)

def closest_category(name: object) -> str | None:
    key = str(name or "").strip().lower().replace("-", "_").replace(" ", "_")
    pool = sorted(set(CATEGORIES) | set(CATEGORY_ALIASES))
    hit = _dl.get_close_matches(key, pool, n=1, cutoff=0.6)
    if not hit:
        return None
    return CATEGORY_ALIASES.get(hit[0], hit[0])

def _parse_year_raw(value: object, fallback: int) -> tuple[int, bool]:
    try:
        return int(str(value).strip()[:4]), True
    except (TypeError, ValueError, AttributeError):
        return fallback, False

def _clamp_limit(value: object) -> int:
    try:
        return max(1, min(25, int(value)))
    except (TypeError, ValueError):
        return 10

def normalize_mode(mode: object) -> str | None:
    text = str(mode or "").strip().lower()
    if not text:
        return "leaders"
    return MODE_ALIASES.get(text)

RAPTOR_JOIN = ("LEFT JOIN silver_raptor_player r ON "
               f"{_player_name_key_sql('r.PLAYER_NAME')} = "
               f"{_player_name_key_sql('h.player_name')} "
               "AND r.SEASON = h.season")

RAPTOR_JOIN_KEYED = ("LEFT JOIN silver_raptor_player r ON "
                     "r.PLAYER_KEY = h.PLAYER_KEY AND r.SEASON = h.season")

_RAPTOR_JOIN_CACHE: dict[tuple, str] = {}


def _raptor_join() -> str:
    try:
        stat = store.DB_PATH.stat()
        key = (str(store.DB_PATH.resolve()), stat.st_mtime_ns, stat.st_size)
    except OSError:
        return RAPTOR_JOIN
    cached = _RAPTOR_JOIN_CACHE.get(key)
    if cached is not None:
        return cached
    join = RAPTOR_JOIN
    try:
        con = store.connect(read_only=True)
        try:
            tables = _warehouse_tables(con)
            if {"silver_raptor_player", "silver_hist_player_seasons"} <= tables:
                rcols = {str(r[1]) for r in con.execute(
                    "PRAGMA table_info(silver_raptor_player)").fetchall()}
                hcols = {str(r[1]) for r in con.execute(
                    "PRAGMA table_info(silver_hist_player_seasons)").fetchall()}
                if "PLAYER_KEY" in rcols and "PLAYER_KEY" in hcols:
                    join = RAPTOR_JOIN_KEYED
        finally:
            con.close()
    except Exception:
        join = _raptor_join()
    if len(_RAPTOR_JOIN_CACHE) > 8:
        _RAPTOR_JOIN_CACHE.clear()
    _RAPTOR_JOIN_CACHE[key] = join
    return join

def _tables() -> set[str]:
    con = store.connect(read_only=True)
    try:
        return _warehouse_tables(con)
    finally:
        con.close()

def _round_value(decimals: int, value: object) -> float | None:
    try:
        out = round(float(value), decimals)
    except (TypeError, ValueError):
        return None
    if out != out:
        return None
    return out

def _row(spec: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any]:
    value = _round_value(spec["decimals"], raw.get("value"))
    season = raw.get("season")
    try:
        label = season_label(season) if season is not None else None
    except (TypeError, ValueError):
        label = None
    out: dict[str, Any] = {
        "player": raw.get("player_name"),
        "team": raw.get("team_abbreviation"),
        "season": season,
        "season_label": label,
        "gp": raw.get("gp"),
        "value": value,
        "display": f"{value:.{spec['decimals']}f}" if value is not None else None,
    }
    raptor = _round_value(2, raw.get("raptor"))
    if raw.get("player_id") is not None:
        out["player_id"] = raw.get("player_id")
    if raptor is not None:
        out["raptor"] = raptor
    return out

def _query(spec: dict[str, Any], where: str, params: list,
           limit: int, raptor: bool) -> list[dict[str, Any]]:
    if spec.get("raptor_only") and not raptor:
        return []
    con = store.connect(read_only=True)
    try:
        hcols = {str(r[1]) for r in con.execute(
            "PRAGMA table_info(silver_hist_player_seasons)").fetchall()}
    finally:
        con.close()
    pid_select = "h.player_id" if "player_id" in hcols else "NULL AS player_id"
    if spec.get("raptor_only"):
        select = f"{pid_select}, h.player_name, h.team_abbreviation, h.season, h.gp, r.RAPTOR_TOTAL AS value, r.RAPTOR_TOTAL AS raptor"
        join = RAPTOR_JOIN
        order = "r.RAPTOR_TOTAL"
        extra = "AND r.RAPTOR_TOTAL IS NOT NULL AND h.min >= 20"
    else:
        col = spec["column"]
        raptor_col = ", r.RAPTOR_TOTAL AS raptor" if raptor else ""
        select = (f"{pid_select}, h.player_name, h.team_abbreviation, h.season, h.gp, "
                  f"h.{col} AS value{raptor_col}")
        join = _raptor_join() if raptor else ""
        order = f"h.{col}"
        extra = f"AND h.{col} IS NOT NULL"
        if spec.get("denominator"):
            extra += f" AND h.{spec['denominator']} >= 2.0"
    rows = store._read_df(
        f"""SELECT {select} FROM silver_hist_player_seasons h {join}
        WHERE {where} AND h.gp >= {MIN_GP} {extra}
        ORDER BY {order} DESC LIMIT {limit}""",
        params,
    )
    return [_row(spec, r) for r in rows if _round_value(spec["decimals"], r.get("value")) is not None]

CURRENT_TOTALS = {
    "pts": "PTS", "reb": "REB", "ast": "AST", "stl": "STL", "blk": "BLK",
    "tov": "TOV", "fgm": "FGM", "fga": "FGA", "fg3m": "FG3M", "fg3a": "FG3A",
    "ftm": "FTM", "fta": "FTA",
}

CURRENT_RATES = {"fg_pct", "fg3_pct", "ft_pct"}

def _leaders_pid_select() -> str:
    con = store.connect(read_only=True)
    try:
        cols = {str(r[1]) for r in con.execute(
            "PRAGMA table_info(silver_leaders_pts)").fetchall()}
    finally:
        con.close()
    return "PLAYER_ID AS player_id, " if "PLAYER_ID" in cols else ""


def _query_current(spec: dict[str, Any], limit: int) -> list[dict[str, Any]]:
    if spec.get("raptor_only"):
        return []
    col = spec["column"]
    try:
        tables = _tables()
    except Exception:
        return []
    if "silver_leaders_pts" not in tables:
        return []
    if col in CURRENT_TOTALS:
        total = CURRENT_TOTALS[col]
        rows = store._read_df(
            f"""SELECT {_leaders_pid_select()}PLAYER AS player_name, TEAM AS team_abbreviation,
            (SELECT CAST(SUBSTR(MAX(_season), 1, 4) AS INT) + 1
             FROM silver_leaders_pts) AS season, GP AS gp,
            CAST({total} AS DOUBLE) / NULLIF(CAST(GP AS DOUBLE), 0) AS value
            FROM silver_leaders_pts
            WHERE _season = (SELECT MAX(_season) FROM silver_leaders_pts)
            AND GP >= {MIN_GP}
            AND {total} IS NOT NULL
            ORDER BY value DESC LIMIT {limit}""",
            [],
        )
    elif col in CURRENT_RATES:
        rate = {"fg_pct": "FG_PCT", "fg3_pct": "FG3_PCT",
                "ft_pct": "FT_PCT"}[col]
        denom = {"fg_pct": "FGA", "fg3_pct": "FG3A", "ft_pct": "FTA"}[col]
        rows = store._read_df(
            f"""SELECT {_leaders_pid_select()}PLAYER AS player_name, TEAM AS team_abbreviation,
            (SELECT CAST(SUBSTR(MAX(_season), 1, 4) AS INT) + 1
             FROM silver_leaders_pts) AS season, GP AS gp,
            CAST({rate} AS DOUBLE) AS value
            FROM silver_leaders_pts
            WHERE _season = (SELECT MAX(_season) FROM silver_leaders_pts)
            AND GP >= {MIN_GP}
            AND {rate} IS NOT NULL AND {denom} >= 2
            ORDER BY value DESC LIMIT {limit}""",
            [],
        )
    else:
        return []
    return [_row(spec, r) for r in rows if _round_value(spec["decimals"], r.get("value")) is not None]

@tool(description='League leaders per season or best single seasons from history. Seasons are end-years (2026 means 2025-26), clamped to 2015..2026.\n\nSeasons are end-years clamped to 2015..2026. Values are per-game\nwarehouse estimates. Empty ranges report honestly, never fabricated.')
def get_historical_leaders(category: str = "pts",
                           start_season: Union[int, str, None] = 2015,
                           end_season: Union[int, str, None] = 2026,
                           limit: Union[int, str, None] = 10,
                           mode: str = "leaders") -> dict[str, Any]:
    canon = normalize_category(category)
    if canon is None:
        valid = ", ".join(sorted(CATEGORIES))
        hint = closest_category(category)
        err = f"unknown category '{category}'; valid categories: {valid}"
        if hint:
            err += f"; did you mean '{hint}'?"
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "meta": {}, "error": err}
    spec = CATEGORIES[canon]
    warnings: list[str] = []
    raw_start, start_ok = _parse_year_raw(start_season, MIN_YEAR)
    raw_end, end_ok = _parse_year_raw(end_season, MAX_YEAR)
    if not start_ok:
        warnings.append(f"start_season '{start_season}' invalid, using {MIN_YEAR}")
    if not end_ok:
        warnings.append(f"end_season '{end_season}' invalid, using {MAX_YEAR}")
    if min(raw_start, raw_end) > MAX_YEAR or max(raw_start, raw_end) < MIN_YEAR:
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "meta": {"category": canon,
                         "requested_range": [raw_start, raw_end]},
                "error": f"no {spec['label']} coverage for seasons {raw_start}..{raw_end}"}
    start, end = raw_start, raw_end
    if start > end:
        start, end = end, start
        warnings.append(f"reversed range swapped to {start}..{end}")
    clamped_start = max(MIN_YEAR, min(MAX_YEAR, start))
    clamped_end = max(MIN_YEAR, min(MAX_YEAR, end))
    if clamped_start != start:
        warnings.append(f"start_season {start} clamped to {clamped_start}")
    if clamped_end != end:
        warnings.append(f"end_season {end} clamped to {clamped_end}")
    start, end = clamped_start, clamped_end
    try:
        raw_limit = int(limit)
        limit_ok = True
    except (TypeError, ValueError):
        raw_limit = 10
        limit_ok = False
    if not limit_ok:
        warnings.append(f"limit '{limit}' invalid, using 10")
    limit = max(1, min(25, raw_limit))
    if limit_ok and limit != raw_limit:
        warnings.append(f"limit {raw_limit} clamped to {limit}")
    mode = normalize_mode(mode)
    if mode is None:
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "error": (f"unknown mode '{mode}'; valid modes: "
                          "leaders (per-season leaders) or best "
                          "(single-season campaigns)"),
                "supported": ["leaders", "best"]}
    try:
        tables = _tables()
    except Exception:
        tables = set()
    if "silver_hist_player_seasons" not in tables:
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "meta": {"category": canon},
                "error": "warehouse table missing: silver_hist_player_seasons"}
    raptor = "silver_raptor_player" in tables
    try:
        if mode == "best":
            hist_end = min(end, 2025)
            rows = _query(spec, "h.season BETWEEN ? AND ?", [start, hist_end], limit, raptor) if start <= hist_end else []
            if end >= 2026 >= start:
                rows = sorted(rows + _query_current(spec, limit),
                              key=lambda r: r.get("value") or 0,
                              reverse=True)[:limit]
            payload: dict[str, Any] = {"leaders": rows}
        else:
            seasons = []
            for year in range(start, end + 1):
                if year == 2026:
                    top = _query_current(spec, limit)
                else:
                    top = _query(spec, "h.season = ?", [year], limit, raptor)
                if top:
                    seasons.append({"season": year, "leaders": top})
            payload = {"seasons": seasons}
            rows = [r for s in seasons for r in s["leaders"]]
    except Exception as exc:
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "meta": {"category": canon, "start_season": start, "end_season": end},
                "error": f"warehouse read failed: {str(exc)[:120]}"}
    if not rows:
        return {"tool": "get_historical_leaders", "ok": False, "rows": {},
                "meta": {"category": canon, "start_season": start, "end_season": end,
                         "mode": mode, "source": "warehouse", "estimated": True},
                "error": f"no {spec['label']} coverage for seasons {start}..{end}"}
    qual = f"GP>={MIN_GP}" + (" MIN>=20" if canon == "raptor" else "")
    meta: dict[str, Any] = {
        "category": canon, "label": spec["label"], "mode": mode,
        "start_season": start, "end_season": end, "limit": limit,
        "display_range": f"{season_label(start)} to {season_label(end)}",
        "qualification": qual,
        "source": "warehouse",
        "estimated": True,
        "values": "per-game season averages; RAPTOR from five-year-old model, not current form",
        "raptor_available": raptor,
        "coverage": "warehouse history plus the latest season present in current leaders",
    }
    if warnings:
        meta["warning"] = "; ".join(warnings)
    return {"tool": "get_historical_leaders", "ok": True, "rows": payload, "meta": meta}
