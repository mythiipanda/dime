
from typing import Any
import datetime as _dt

from langchain_core.tools import tool

from .. import store
from ._core import canonical_gamelog_sql, clamp_season, coerce_player_id, coerce_team_id, resolve_season
from .splits import _resolve_name, opponent_abbr, parse_game_date
from .league._helpers import _warehouse_tables

SMALL_SAMPLE_GP = 5

class HeadToHeadSchemaError(Exception):

    gap_kind = "headtohead/schema_unavailable"

    def __init__(self, detail: str = "") -> None:
        self.detail = str(detail)
        super().__init__(
            "Player game logs lack columns needed for head-to-head"
            + (f": {self.detail}" if self.detail else ""))

def _f(value: object) -> float:
    try:
        if value is None or value == "":
            return 0.0
        return float(value)
    except (TypeError, ValueError):
        return 0.0

def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    gp = len(rows or [])
    if gp == 0:
        return {"gp": 0, "ppg": 0.0, "rpg": 0.0, "apg": 0.0,
                "fg_pct": 0.0, "ts_pct": 0.0, "w": 0, "l": 0}
    fgm = sum(_f(r.get("FGM")) for r in rows)
    fga = sum(_f(r.get("FGA")) for r in rows)
    pts = sum(_f(r.get("PTS")) for r in rows)
    fta = sum(_f(r.get("FTA")) for r in rows)
    ts_den = 2 * (fga + 0.44 * fta)
    wins = sum(1 for r in rows if str(r.get("WL") or "").upper() == "W")
    return {
        "gp": gp,
        "ppg": round(pts / gp, 1),
        "rpg": round(sum(_f(r.get("REB")) for r in rows) / gp, 1),
        "apg": round(sum(_f(r.get("AST")) for r in rows) / gp, 1),
        "fg_pct": round(fgm / fga, 3) if fga else 0.0,
        "ts_pct": round(pts / ts_den, 3) if ts_den > 0 else 0.0,
        "w": wins,
        "l": sum(1 for r in rows if str(r.get("WL") or "").upper() == "L"),
    }

def deltas(opp: dict[str, Any], base: dict[str, Any]) -> dict[str, float]:
    out: dict[str, float] = {}
    for key in ("ppg", "rpg", "apg", "fg_pct", "ts_pct"):
        places = 1 if key.endswith("pg") else 3
        out[key] = round(_f(opp.get(key)) - _f(base.get(key)), places)
    return out

def vs_opponent(rows: list[dict[str, Any]], abbr: str) -> list[dict[str, Any]]:
    want = str(abbr or "").strip().upper()
    return [r for r in (rows or [])
            if opponent_abbr(r.get("MATCHUP")) == want]

def _load_player_games(pid: int, season: str) -> list[dict[str, Any]]:

    season = resolve_season(season)
    con = store.connect(read_only=True)
    cols = ("GAME_DATE", "Game_ID", "MATCHUP", "WL", "MIN", "FGM", "FGA",
            "FG3M", "FG3A", "FTM", "FTA", "REB", "AST", "STL", "BLK",
            "TOV", "PTS", "PLUS_MINUS")
    try:
        tables = _warehouse_tables(con)
        if "silver_player_gamelogs" not in tables:
            return []
        have = {r[1] for r in con.execute(
            "PRAGMA table_info(silver_player_gamelogs)").fetchall()}
        missing = [c for c in (*cols, "Player_ID", "_season")
                   if c not in have]
        if missing:
            raise HeadToHeadSchemaError(", ".join(missing))
        fetched = con.execute(
            "SELECT " + ", ".join(cols) + " FROM silver_player_gamelogs"
            " WHERE Player_ID = ? AND _season = ? AND "
            + canonical_gamelog_sql(),
            [pid, season],
        ).fetchall()
    finally:
        con.close()
    rows = [dict(zip(cols, r)) for r in fetched]
    rows.sort(key=lambda r: parse_game_date(r.get("GAME_DATE"))
              or _dt.date.min, reverse=True)
    return rows

def _team_abbr(opponent: str) -> tuple[str, str]:
    tid = coerce_team_id(opponent)
    from nba_api.stats.static import teams

    for t in teams.get_teams():
        if t.get("id") == tid:
            return (str(t.get("abbreviation", "")).upper(),
                    str(t.get("full_name", "")))
    return str(opponent).upper(), str(opponent)

def _coverage_note() -> str:
    try:
        con = store.connect(read_only=True)
        try:
            seasons = sorted(
                {row[0] for row in con.execute(
                    "SELECT DISTINCT _season FROM silver_player_gamelogs"
                ).fetchall() if row[0]},
                key=lambda s: s[:4],
            )
        finally:
            con.close()
    except Exception:
        return ("silver_player_gamelogs covers the seasons stored in the"
                " warehouse; vs-opponent is compared to the season"
                " baseline, not a career baseline")
    if not seasons:
        return ("silver_player_gamelogs covers the seasons stored in the"
                " warehouse; vs-opponent is compared to the season"
                " baseline, not a career baseline")
    if len(seasons) == 1:
        return (f"silver_player_gamelogs covers {seasons[0]} only;"
                " vs-opponent is compared to the season"
                " baseline, not a career baseline")
    return (f"silver_player_gamelogs covers {seasons[0]}–{seasons[-1]}"
            " only; vs-opponent is compared to the season"
            " baseline, not a career baseline")

@tool(description='How a player has done against one opponent team.\n\nplayer: name, nickname, or id (same resolution as every other tool).\nopponent: team name, abbreviation, or id, e.g. "Knicks" or "NYK".\nseason: warehouse covers recent seasons through the in-progress one; other seasons clamp.\n\nReturns the player\'s game logs against the opponent (most recent\nfirst), vs-opponent averages next to the season baseline, the deltas\nbetween them, and the player\'s team record in those games. Fewer\nthan 5 games sets small_sample and says so plainly. Warehouse only;\nplayer-vs-player is not supported.\nIf `opponent` names a PLAYER (e.g. "Shai Gilgeous-Alexander"), it\nresolves to that player\'s current team so the lane still answers the\nmeetings between the two players\' teams instead of erroring; the\nresolution is disclosed in the note.')
def get_head_to_head(player: str, opponent: str,
                     season: str | None = None) -> dict[str, Any]:
    season = resolve_season(season)
    season = clamp_season(season)
    try:
        pid = coerce_player_id(player)
    except ValueError as exc:
        return {"tool": "get_head_to_head", "ok": False, "error": str(exc)}
    opp_player_note = ""
    try:
        abbr, full_name = _team_abbr(opponent)
    except ValueError:

        try:
            import time as _time
            from collections import Counter as _Counter

            from .. import store as _store
            from ._core import coerce_player_id as _cpi
            opp_pid = _cpi(opponent)
            ab = ""
            if opp_pid:
                for _ in range(3):
                    try:
                        con = _store.connect(read_only=True)
                        try:
                            _rows = con.execute(
                                "SELECT MATCHUP FROM silver_player_gamelogs"
                                " WHERE _season = ? AND Player_ID = ? AND "
                                + canonical_gamelog_sql() + " LIMIT 40",
                                [season, opp_pid]).fetchall()
                        finally:
                            con.close()
                        c = _Counter(str(r[0] or "").split(" ")[0]
                                     for r in _rows)
                        c.pop("", None)
                        ab = c.most_common(1)[0][0] if c else ""
                        break
                    except Exception:
                        _time.sleep(0.2)
            if not ab:
                return {"tool": "get_head_to_head", "ok": False,
                        "error": f"unknown team or player: {opponent}"}
            abbr, full_name = _team_abbr(ab)
            opp_player_note = (f"opponent '{opponent}' resolved to "
                               f"team {abbr}; games are {player} vs "
                               f"{abbr} (meetings between their teams)")
        except Exception as exc:
            return {"tool": "get_head_to_head", "ok": False,
                    "error": f"unknown team or player: {opponent} ({exc})"}
    games = _load_player_games(pid, season)
    if not games:
        return {"tool": "get_head_to_head", "ok": False,
                "error": f"no gamelog data for {player} in the warehouse"
                         f" ({season})"}
    name = _resolve_name(pid, str(player))
    matchup_games = vs_opponent(games, abbr)
    matchup_games.sort(key=lambda r: parse_game_date(r.get("GAME_DATE"))
                       or _dt.date.min, reverse=True)
    baseline = summarize(games)
    opp_line = summarize(matchup_games)
    small = opp_line["gp"] < SMALL_SAMPLE_GP
    if matchup_games:
        own_team = str(matchup_games[0].get("MATCHUP", "")).split(" ")[0]
    else:
        own_team = str(games[0].get("MATCHUP", "")).split(" ")[0]
    game_rows = []
    for g in matchup_games:
        gdate = parse_game_date(g.get("GAME_DATE"))
        game_rows.append({
            "date": gdate.isoformat() if gdate else None,
            "game_id": g.get("Game_ID"),
            "matchup": g.get("MATCHUP"),
            "home": "vs." in str(g.get("MATCHUP") or ""),
            "pts": _f(g.get("PTS")),
            "reb": _f(g.get("REB")),
            "ast": _f(g.get("AST")),
            "stl": _f(g.get("STL")),
            "blk": _f(g.get("BLK")),
            "tov": _f(g.get("TOV")),
            "fgm": _f(g.get("FGM")),
            "fga": _f(g.get("FGA")),
            "fg3m": _f(g.get("FG3M")),
            "fg3a": _f(g.get("FG3A")),
            "min": g.get("MIN"),
            "plus_minus": _f(g.get("PLUS_MINUS")),
            "wl": str(g.get("WL") or "").upper(),
        })
    notes = []
    if opp_player_note:
        notes.append(opp_player_note)
    if small:
        notes.append(f"only {opp_line['gp']} game(s) vs {abbr}: treat the"
                     " averages as noisy")
    note = "; ".join(notes) or None
    return {
        "tool": "get_head_to_head",
        "ok": True,
        "rows": {
            "player": name,
            "player_id": pid,
            "player_team": own_team,
            "opponent": abbr,
            "opponent_name": full_name,
            "vs_opponent": opp_line,
            "season_baseline": baseline,
            "deltas": deltas(opp_line, baseline),
            "team_record": f"{opp_line['w']}-{opp_line['l']}",
            "games": game_rows,
            "small_sample": small,
            "note": note,
        },
        "meta": {
            "source": "warehouse",
            "season": season,
            "coverage_note": _coverage_note(),
        },
    }
