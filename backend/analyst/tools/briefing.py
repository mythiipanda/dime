from typing import Any

from langchain_core.tools import tool

from .common import call_sync, finish_strict_rows


def _today_game_rows(items: Any, category: str, default_status: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for g in items or []:
        if not isinstance(g, dict):
            continue
        vpts = g.get("VISITOR_TEAM_PTS")
        hpts = g.get("HOME_TEAM_PTS")
        home_abbr = g.get("HOME_TEAM_ABBREVIATION")
        away_abbr = g.get("VISITOR_TEAM_ABBREVIATION")
        rows.append({
            "category": category,
            "home_team": home_abbr,
            "away_team": away_abbr,
            "score": f"{vpts if vpts is not None else '?'}-{hpts if hpts is not None else '?'}",
            "status": g.get("GAME_STATUS_TEXT") or default_status,
            "player": None,
            "team": None,
            "detail": f"{away_abbr or '?'} @ {home_abbr or '?'}",
        })
    return rows


def _today_rows(res: dict[str, Any]) -> list[dict[str, Any]]:
    raw_rows = res.get("rows")
    if isinstance(raw_rows, list):
        return [r for r in raw_rows if isinstance(r, dict)]
    if not isinstance(raw_rows, dict):
        return []
    rows = _today_game_rows(raw_rows.get("last_night"), "last_night", "FINAL")
    rows.extend(_today_game_rows(raw_rows.get("tonight"), "tonight", "SCHEDULED"))
    for m in raw_rows.get("movers") or []:
        if isinstance(m, dict):
            rows.append({
                "category": "mover", "home_team": None, "away_team": None,
                "score": None, "status": None,
                "player": m.get("PLAYER"), "team": m.get("TEAM"),
                "detail": f"{m.get('RANK_CHANGE', '')} rank ({m.get('PTS_CHANGE', '')} pts)".strip(),
            })
    for s in raw_rows.get("streaks") or []:
        if isinstance(s, dict):
            rows.append({
                "category": "streak", "home_team": None, "away_team": None,
                "score": f"{s.get('W', '')}-{s.get('L', '')}".strip("-"),
                "status": s.get("STREAK"), "player": None, "team": s.get("TEAM"),
                "detail": f"{s.get('GAMES', '')} games".strip(),
            })
    return rows


def register() -> dict[str, Any]:
    from shared.tools.today import get_today as _orig_get_today

    @tool("get_today", description=_orig_get_today.description)
    def get_today(season: str | None = None) -> dict:
        cols = ["category", "home_team", "away_team", "score", "status", "player", "team", "detail"]
        res = call_sync(_orig_get_today, "get_today", {"season": season})
        return finish_strict_rows(res, "get_today", cols, "Today home view lookup failed", _today_rows, fixed_cols=True)

    return {"get_today": get_today}
