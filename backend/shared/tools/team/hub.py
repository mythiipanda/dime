import sys
from typing import Any

from langchain_core.tools import tool


def _pkg():
    return sys.modules[__package__]


def _validate_team_season_rows(
    games: list[dict[str, Any]],
    resolved_team_id: int,
    resolved_season: str,
) -> tuple[int, int, int] | None:
    game_ids: set[str] = set()
    wins = losses = total_points = 0
    for game in games:
        game_id = str(game.get("Game_ID") or "").strip()
        row_team_id = game.get("Team_ID")
        row_season = game.get("_season")
        result = str(game.get("WL") or "").strip().upper()
        raw_points = game.get("PTS")
        if (not game_id or game_id in game_ids
                or str(row_team_id) != str(resolved_team_id)
                or str(row_season) != resolved_season
                or result not in {"W", "L"}
                or isinstance(raw_points, bool)):
            return None
        try:
            points = int(raw_points)
        except (TypeError, ValueError, OverflowError):
            return None
        if points != raw_points:
            return None
        game_ids.add(game_id)
        wins += result == "W"
        losses += result == "L"
        total_points += points
    return wins, losses, total_points


@tool(description=(
    "Available warehouse regular-season summary for one resolved team and "
    "season: games, wins, losses, total points, and points per game. "
    "Uses all matching silver_hist_gamelogs rows; warehouse completeness "
    "is not guaranteed. Requires an explicit regular-season task scope."))
def get_team_season_summary(
    team_id: str | int | None = None,
    season: str | None = None,
    period_scope: str = "unspecified",
) -> dict[str, Any]:
    pkg = _pkg()
    if period_scope != "regular_season":
        return {"tool": "get_team_season_summary", "ok": False,
                "error": "only explicit regular-season scope is supported"}
    if team_id is None:
        return {"tool": "get_team_season_summary", "ok": False,
                "error": "a resolved team is required"}
    try:
        resolved_team_id = pkg.coerce_team_id(team_id)
    except (TypeError, ValueError):
        return {"tool": "get_team_season_summary", "ok": False,
                "error": pkg.team_error_message(team_id)}
    try:
        resolved_season = pkg.resolve_season(season)
    except (TypeError, ValueError):
        return {"tool": "get_team_season_summary", "ok": False,
                "error": "season scope could not be resolved"}

    games = pkg._hist_team_games(resolved_team_id, resolved_season)
    if not games:
        return {"tool": "get_team_season_summary", "ok": False,
                "error": pkg.season_rows_error(
                    None, "silver_hist_gamelogs", resolved_season,
                    pkg._abbrev(str(resolved_team_id)))}

    validated = _validate_team_season_rows(games, resolved_team_id, resolved_season)
    if validated is None:
        return {"tool": "get_team_season_summary", "ok": False,
                "error": "warehouse rows do not establish team-game summary fields"}
    wins, losses, total_points = validated
    count = len(games)
    from ... import store as _store

    std = pkg._std_context(resolved_team_id, resolved_season, games)
    return {
        "tool": "get_team_season_summary",
        "ok": True,
        "rows": [{
            "TEAM_ID": resolved_team_id,
            "SEASON": resolved_season,
            "PERIOD_SCOPE": period_scope,
            "GAMES": count,
            "WINS": wins,
            "LOSSES": losses,
            "PTS": total_points,
            "PPG": total_points / count,
        }],
        "meta": {
            "source": "warehouse:silver_hist_gamelogs",
            **_store.warehouse_identity(),
            "season": resolved_season,
            **({"season_to_date": std} if std else {}),
            "coverage": (
                "Summary of rows available for this team, season, and "
                "regular-season source; season completeness is unverified."),
            "data_note": "Values describe available warehouse rows only.",
        },
    }


@tool(description='Game log plus roster for one team id. Warehouse first.')
def get_team_hub(team_id: str | int, season: str | None = None) -> dict[str, Any]:
    pkg = _pkg()
    season = pkg.resolve_season(season)
    team_id = pkg.coerce_team_id(team_id)
    games, meta = pkg._warehouse_or_live(
        "silver_team_games", "_season = ? AND _entity = ?",
        [season, f"team:{team_id}"],
        lambda: pkg.nba_stats.team_gamelog(team_id, season), season,
        entity=f"team:{team_id}", ttl_s=pkg.TTL_GAMELOG,
    )
    full_season_rows = False
    if not games and pkg.season_static(season) and meta.get("error"):
        hist = pkg._hist_team_games(team_id, season)
        if hist:
            games = hist
            full_season_rows = True
            meta = {"rows": len(games), "cached": True,
                    "source": "warehouse:silver_hist_gamelogs",
                    "season": season, "season_type": "regular-season",
                    "static_season": True,
                    "note": "historical season served from the "
                            "silver_hist_gamelogs regular-season slice "
                            "(same rows silver_team_games is promoted from)"}
    if not full_season_rows:
        try:
            full_season_rows = bool(games) and len(games) >= int(
                meta.get("rows", 0) or 0)
        except (TypeError, ValueError):
            full_season_rows = False
    summary = pkg._team_game_summary(games, full_season_rows)
    roster, _ = pkg._warehouse_or_live(
        "silver_rosters", "_season = ? AND _entity = ?",
        [season, f"team:{team_id}"],
        lambda: pkg.nba_stats.team_roster(team_id, season), season,
        entity=f"team:{team_id}", ttl_s=pkg.TTL_ROSTER,
    )
    if not roster or "PLAYER" not in (roster[0] if roster else {}):
        from ... import store as _store
        from ..gamelog import _team_abbr as _tabbr_fn

        abbr, _full = _tabbr_fn(team_id)
        frame = _store.read_frame(
            "silver_player_season", '"TEAM" = ? AND _season = ?',
            [abbr, season])
        if frame.height:
            roster = sorted(
                ({"PLAYER": r.get("PLAYER"), "TEAM": r.get("TEAM"),
                  "AGE": r.get("AGE"), "GP": r.get("GP"),
                  "PPG": r.get("PPG"), "RPG": r.get("RPG"),
                  "APG": r.get("APG")}
                 for r in frame.to_dicts()),
                key=lambda r: -(r.get("GP") or 0))
    std = pkg._std_context(team_id, season, games)
    if std:
        meta = {**meta, "season_to_date": std}
    return {
        "tool": "get_team_hub", "ok": True,
        "rows": {"roster": roster, "summary": summary, "games": games},
        "meta": meta,
    }


@tool(description='Scoreboard for one date. Date format is MM/DD/YYYY.')
def get_games_on_date(game_date: str, season: str | None = None) -> dict[str, Any]:
    pkg = _pkg()
    season = pkg.resolve_season(season)
    past = pkg.is_past_game_date(game_date)
    rows, meta = pkg._warehouse_or_live(
        "silver_scoreboard", "_season = ? AND _entity = ?",
        [season, f"date:{game_date}"],
        lambda: pkg.nba_stats.scoreboard(game_date, season), season,
        entity=f"date:{game_date}", live_first=(not past),
        ttl_s=(pkg.TTL_SCOREBOARD_PAST if past else None),
    )
    for r in rows:
        gid = r.get("GAME_ID")
        if gid:
            r["LINKS"] = pkg.game_links(str(gid))
    return {"tool": "get_games_on_date", "ok": True, "rows": rows, "meta": meta}


@tool(description='Post-game recap data: boxscore top five plus team totals.')
def get_recap(game_id: str, season: str | None = None) -> dict[str, Any]:
    pkg = _pkg()
    season = pkg.resolve_season(season)
    res = pkg.nba_stats.boxscore_traditional(game_id, season)
    if not res.ok or res.frame.height == 0:
        return {"tool": "get_recap", "ok": False,
                "error": res.error or "empty upstream response"}
    try:
        name_col = next((c for c in ("PLAYER_NAME", "nameI") if c in res.frame.columns),
                        res.frame.columns[9])
        team_col = next((c for c in ("TEAM_ABBREVIATION", "teamTricode") if c in res.frame.columns),
                        res.frame.columns[2])
        pts_col = next((c for c in ("PTS", "points") if c in res.frame.columns),
                       res.frame.columns[-2])
        reb_col = next((c for c in ("REB", "reboundsTotal") if c in res.frame.columns),
                       res.frame.columns[-4])
        ast_col = next((c for c in ("AST", "assists") if c in res.frame.columns),
                       res.frame.columns[-3])
        top = (res.frame.sort(pts_col, descending=True).head(5)
               .select(name_col, team_col, pts_col, reb_col, ast_col)
               .rename({name_col: "PLAYER", team_col: "TEAM",
                        pts_col: "PTS", reb_col: "REB", ast_col: "AST"})
               .to_dicts())
    except Exception as exc:
        return {"tool": "get_recap", "ok": False, "error": str(exc)[:160]}
    return {"tool": "get_recap", "ok": True, "rows": top,
            "meta": {"source": res.meta.source, "fetched_at": res.meta.fetched_at,
                     "rows": len(top), "cached": False,
                     "links": pkg.game_links(game_id)}}
