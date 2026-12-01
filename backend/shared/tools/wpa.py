
import re
from collections import Counter
from typing import Any, Union

from langchain_core.tools import tool

from .. import store
from ._core import resolve_season
from .wpamodel import TIPOFF_SEC, seconds_remaining, win_probability
from .league._helpers import _warehouse_tables

MIN_YEAR, MAX_YEAR = 2021, 2025
MIN_EVENTS_DEFAULT = 100
_PLAYER_NAMES: dict[int, str] | None = None

def season_label(end_year: int) -> str:
    return f"{end_year - 1}-{str(end_year)[-2:]}"

def clamp_season_year(value: object, fallback: int = MAX_YEAR) -> tuple[int | None, str | None]:
    text = str(value).strip()
    slug = re.fullmatch(r"(\d{4})-(\d{2})", text)
    if slug:
        year = 2000 + int(slug.group(2))
    else:
        try:
            year = int(text[:4])
        except (TypeError, ValueError, AttributeError):
            return fallback, f"season '{value}' invalid, using {fallback}"
    if year > MAX_YEAR:
        return None, None
    if year < MIN_YEAR:
        return MIN_YEAR, f"season {year} clamped to {MIN_YEAR}"
    return year, None

def clamp_limit(value: object) -> int:
    try:
        return max(1, min(25, int(value)))
    except (TypeError, ValueError):
        return 10

def clamp_min_events(value: object) -> int:
    try:
        return max(1, int(value))
    except (TypeError, ValueError):
        return MIN_EVENTS_DEFAULT

COLUMNS = ("game_id, action_number, clock, period, team_tricode,"
           " person_id, player_name, location, score_home, score_away,"
           " action_type")

def _parse_score(raw: object) -> int | None:
    try:
        return int(str(raw))
    except (TypeError, ValueError):
        return None

def _display_name(person_id: object, fallback: str) -> str:
    global _PLAYER_NAMES
    try:
        pid = int(str(person_id))
    except (TypeError, ValueError):
        return fallback
    if _PLAYER_NAMES is None:
        try:
            from nba_api.stats.static import players as _players
            _PLAYER_NAMES = {
                int(row["id"]): str(row.get("full_name") or "")
                for row in _players.get_players()
                if row.get("id") is not None
            }
        except (ImportError, KeyError, TypeError, ValueError):
            _PLAYER_NAMES = {}
    return _PLAYER_NAMES.get(pid) or fallback

def _credit(players: dict[str, dict[str, Any]], gid: str,
            evt: tuple, home: str, delta: float) -> None:
    _, _, _, _, tri, pid, name, loc, _, _, _ = evt
    if not pid or not name:
        return
    loc, tri = loc or "", tri or ""
    if loc == "h":
        is_home = True
    elif loc == "v":
        is_home = False
    elif tri:
        is_home = tri == home
    else:
        return
    signed = delta if is_home else -delta
    key = str(pid)
    entry = players.get(key)
    if entry is None:
        entry = {
            "player_id": pid, "player": name, "wpa": 0.0,
            "events": 0, "plus_events": 0, "minus_events": 0,
            "games": set(), "teams": Counter(),
        }
        players[key] = entry
    entry["wpa"] += signed
    entry["events"] += 1
    if signed > 0:
        entry["plus_events"] += 1
    elif signed < 0:
        entry["minus_events"] += 1
    entry["games"].add(gid)
    if tri:
        entry["teams"][tri] += 1

def _score_game(gid: str, grows: list[tuple],
                players: dict[str, dict[str, Any]]) -> None:
    votes: Counter = Counter()
    for row in grows:
        if (row[7] or "") == "h" and row[4]:
            votes[str(row[4])] += 1
    if not votes:
        return
    home = votes.most_common(1)[0][0]
    seen: dict[Any, tuple] = {}
    for row in grows:
        an = row[1]
        if an not in seen:
            seen[an] = row
        elif not seen[an][10] and row[10]:
            seen[an] = row
    lead_home, lead_away = 0, 0
    before = win_probability(0, TIPOFF_SEC)
    for an in sorted(seen):
        evt = seen[an]
        sh = _parse_score(evt[8])
        sa = _parse_score(evt[9])
        if sh is not None:
            lead_home = sh
        if sa is not None:
            lead_away = sa
        sec = seconds_remaining(evt[2], evt[3])
        if sec is None:
            continue
        after = win_probability(lead_home - lead_away, sec)
        delta = after - before
        before = after
        _credit(players, gid, evt, home, delta)

_WPA_PLAYERS_CACHE: dict = {}
_WPA_CACHE_LIMIT = 8


def _season_players(fresh, label: str, rows: list) -> tuple[dict, int, int]:
    key = (label, fresh) if fresh else None
    if key is not None and key in _WPA_PLAYERS_CACHE:
        return _WPA_PLAYERS_CACHE[key]
    players = score_events(rows)
    entry = (players, len(rows), len({str(r[0]) for r in rows}))
    if key is not None:
        if len(_WPA_PLAYERS_CACHE) >= _WPA_CACHE_LIMIT:
            _WPA_PLAYERS_CACHE.clear()
        _WPA_PLAYERS_CACHE[key] = entry
    return entry


def score_events(rows: list) -> dict[str, dict[str, Any]]:
    players: dict[str, dict[str, Any]] = {}
    game = None
    grows: list[tuple] = []
    for row in rows:
        if isinstance(row, dict):
            row = (row.get("game_id"), row.get("action_number"),
                   row.get("clock"), row.get("period"),
                   row.get("team_tricode"), row.get("person_id"),
                   row.get("player_name"), row.get("location"),
                   row.get("score_home"), row.get("score_away"),
                   row.get("action_type"))
        if row[0] != game:
            if grows:
                _score_game(str(game), grows, players)
            game, grows = row[0], [row]
        else:
            grows.append(row)
    if grows:
        _score_game(str(game), grows, players)
    return players

@tool(description='WPA-by-play leaderboard for one season. Season is an end-year clamped to 2021..2025.\n\nDeltas come from the fitted win-probability model before and after\neach play, credited to the acting player. Documented estimates.')
def get_wpa_leaders(season: Union[int, str, None] = 2025,
                     limit: Union[int, str, None] = 10,
                     min_events: Union[int, str, None] = MIN_EVENTS_DEFAULT) -> dict[str, Any]:
    season = resolve_season(season)
    warnings: list[str] = []
    year, season_warning = clamp_season_year(season)
    if season_warning:
        warnings.append(season_warning)
    if year is None:
        return {"tool": "get_wpa_leaders", "ok": False, "rows": {},
                "meta": {"requested_season": season,
                         "source": "warehouse silver_hist_pbp",
                         "estimated": True},
                "error": f"no WPA coverage for season {season}; "
                         f"play-by-play covers end-years {MIN_YEAR}..{MAX_YEAR}"}
    try:
        raw_limit = int(limit)
        limit_ok = True
    except (TypeError, ValueError):
        raw_limit, limit_ok = 10, False
    if not limit_ok:
        warnings.append(f"limit '{limit}' invalid, using 10")
    limit = max(1, min(25, raw_limit))
    if limit_ok and limit != raw_limit:
        warnings.append(f"limit {raw_limit} clamped to {limit}")
    try:
        raw_floor = int(min_events)
        floor_ok = True
    except (TypeError, ValueError):
        raw_floor, floor_ok = MIN_EVENTS_DEFAULT, False
    if not floor_ok:
        warnings.append(f"min_events '{min_events}' invalid, using {MIN_EVENTS_DEFAULT}")
    floor = max(1, raw_floor)
    label = season_label(year)
    try:
        con = store.connect(read_only=True)
        try:
            from ..persist_cache import warehouse_freshness
            fresh = warehouse_freshness(con)
            tables = _warehouse_tables(con)
            if "silver_hist_pbp" not in tables:
                return {"tool": "get_wpa_leaders", "ok": False, "rows": {},
                        "meta": {"season": year,
                                 "source": "warehouse silver_hist_pbp",
                                 "estimated": True},
                        "error": "warehouse table missing: silver_hist_pbp"}
            cache_key = (label, fresh) if fresh else None
            cached = _WPA_PLAYERS_CACHE.get(cache_key) if cache_key is not None else None
            if cached is None:
                rows = con.execute(
                    f"""SELECT {COLUMNS} FROM silver_hist_pbp WHERE _season = ?
                    ORDER BY game_id, action_number""",
                    [label],
                ).fetchall()
            else:
                rows = []
        finally:
            con.close()
    except Exception as exc:
        return {"tool": "get_wpa_leaders", "ok": False, "rows": {},
                "meta": {"season": year, "season_label": label},
                "error": f"warehouse read failed: {str(exc)[:120]}"}
    if cached is None:
        if not rows:
            return {"tool": "get_wpa_leaders", "ok": False, "rows": {},
                    "meta": {"season": year, "season_label": label},
                    "error": f"no play-by-play coverage for season {label}"}
        players, event_count, game_count = _season_players(fresh, label, rows)
    else:
        players, event_count, game_count = cached
    leaders = []
    for entry in players.values():
        if entry["events"] < floor:
            continue
        teams = entry["teams"]
        games = len(entry["games"])
        wpa = round(entry["wpa"], 3)
        leaders.append({
            "player": _display_name(entry["player_id"], entry["player"]),
            "player_id": entry["player_id"],
            "team": teams.most_common(1)[0][0] if teams else "",
            "wpa": wpa,
            "wpa_g": round(entry["wpa"] / games, 3) if games else 0.0,
            "events": entry["events"],
            "plus_events": entry["plus_events"],
            "minus_events": entry["minus_events"],
            "games": games,
        })
    leaders.sort(key=lambda r: r["wpa"], reverse=True)
    if not leaders:
        return {"tool": "get_wpa_leaders", "ok": False, "rows": {},
                "meta": {"season": year, "season_label": label,
                         "min_events": floor,
                         "source": "warehouse silver_hist_pbp",
                         "estimated": True},
                "error": f"no players with {floor}+ events in season {label}"}
    for rank, row in enumerate(leaders[:limit], 1):
        row["rank"] = rank
    meta: dict[str, Any] = {
        "season": year, "season_label": label, "limit": limit,
        "min_events": floor, "players": len(leaders),
        "games": game_count,
        "events": event_count,
        "model": "fitted WP sigmoid(B0+B1*lead/sqrt(sec+360)); "
                 "delta credited to the acting player; paired rows share one "
                 "action_number credited to shooter/committer only",
        "source": "warehouse silver_hist_pbp",
        "estimated": True,
        "values": "WPA sums credit makers and debit missers",
        "limits": "no steal or block credit; no opponent or teammate "
                  "adjustment; cumulative totals reward games played",
    }
    if warnings:
        meta["warning"] = "; ".join(warnings)
    return {"tool": "get_wpa_leaders", "ok": True,
            "rows": {"leaders": leaders[:limit]}, "meta": meta}
