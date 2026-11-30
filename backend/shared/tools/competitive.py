
from collections import Counter
from typing import Any

import duckdb
from langchain_core.tools import tool

from ._core import clamp_season, resolve_season, team_error_message
from .league._helpers import _warehouse_tables

_TOOL_NAME = "get_competitive_ratings"

_MARGIN_SWEEP = (10, 20, 30)

_DEFINITION = (
    "Competitive MOV is a team's average margin of victory after "
    "excluding blowout games (final margin above the threshold); "
    "padding_delta is full-season MOV minus competitive MOV. The tool is "
    "descriptive only: it reports the numbers, the win/loss split of the "
    "excluded games, and padding_delta's sensitivity to the threshold. It "
    "does not judge whether a team's rating is 'real'."
)

_CAVEATS = (
    "Game-level exclusion, not possession-level scrubbing: garbage time "
    "within competitive games is NOT removed, and the final-margin proxy "
    "misclassifies in both directions -- a hard-fought game that ends +21 "
    "on a late free-throw parade is excluded as a 'blowout', while a game "
    "that was decided early but finished +18 stays in. Exclusion is a "
    "lens, not purification: blowout wins carry real dominance signal "
    "(consistently beating weak teams by 25 is evidence of strength), so "
    "competitive MOV systematically underrates teams that dominate weak "
    "opponents. MOV per game approximates net rating but is not "
    "pace-adjusted. Cleaning the Glass's exact garbage-time scrub needs "
    "play-by-play score progression and starters-on-floor data, which this "
    "warehouse does not carry."
)

def clamp_blowout_margin(value: object) -> float:
    try:
        margin = float(value)
    except (TypeError, ValueError):
        return 20.0
    if margin != margin:
        return 20.0
    return min(40.0, max(1.0, margin))

def _norm_season_type(s: object) -> str:
    return "".join(
        c for c in str(s or "").strip().lower() if c.isalnum())

def map_season_type(raw: object, distinct: list[str]) -> str | None:
    want = _norm_season_type(raw)
    if want in ("", "all", "both"):
        return "all"
    if want in ("regular", "regularseason", "reg"):
        for cand in distinct or []:
            if "regular" in _norm_season_type(cand):
                return cand
        return None
    if want in ("playoff", "playoffs", "postseason", "post", "po"):
        for cand in distinct or []:
            norm = _norm_season_type(cand)
            if "playoff" in norm or "post" in norm:
                return cand
        return None
    for cand in distinct or []:
        if want == _norm_season_type(cand):
            return cand
    return None

def _scope_stats(movs: list[float], margin: float) -> dict[str, Any]:
    gp = len(movs)
    mov_full = round(sum(movs) / gp, 2) if gp else None
    comp = [m for m in movs if abs(m) <= margin]
    gp_comp = len(comp)
    mov_comp = round(sum(comp) / gp_comp, 2) if gp_comp else None
    padding_delta = (
        round(mov_full - mov_comp, 2)
        if mov_full is not None and mov_comp is not None
        else None
    )
    return {
        "blowout_margin": margin,
        "gp": gp,
        "mov_full": mov_full,
        "gp_comp": gp_comp,
        "mov_comp": mov_comp,
        "padding_delta": padding_delta,
    }

def summarize_team(
    abbr: str,
    movs: list[float],
    blowout_margin: float,
    min_games: int = 10,
) -> dict[str, Any]:
    margin = clamp_blowout_margin(blowout_margin)
    movs = [float(m) for m in (movs or [])]
    try:
        floor = int(min_games)
    except (TypeError, ValueError):
        floor = 10
    floor = max(0, floor)
    gp = len(movs)
    main = _scope_stats(movs, margin)
    blowout_wins_gp = sum(1 for m in movs if m > margin)
    blowout_losses_gp = sum(1 for m in movs if m < -margin)
    comp = [m for m in movs if abs(m) <= margin]
    wins = sum(1 for m in comp if m > 0)
    sensitivity = [
        {k: v for k, v in _scope_stats(movs, float(m)).items()
         if k in ("blowout_margin", "gp_comp", "mov_comp", "padding_delta")}
        for m in _MARGIN_SWEEP
    ]
    return {
        "team": str(abbr or "").upper(),
        "gp": gp,
        "mov_full": main["mov_full"],
        "gp_comp": main["gp_comp"],
        "mov_comp": main["mov_comp"],
        "padding_delta": main["padding_delta"],
        "blowout_gp": blowout_wins_gp + blowout_losses_gp,
        "blowout_wins_gp": blowout_wins_gp,
        "blowout_losses_gp": blowout_losses_gp,
        "blowout_wins_share": round(blowout_wins_gp / gp, 3) if gp else 0.0,
        "blowout_losses_share": (
            round(blowout_losses_gp / gp, 3) if gp else 0.0),
        "competitive_record": {"w": wins, "l": len(comp) - wins},
        "low_sample": main["gp_comp"] < floor,
        "sensitivity": sensitivity,
    }

_STATIC_TEAMS: list | None = None


def _static_teams() -> list:
    global _STATIC_TEAMS
    if _STATIC_TEAMS is None:
        from nba_api.stats.static import teams

        _STATIC_TEAMS = teams.get_teams()
    return _STATIC_TEAMS


def _team_abbr_lookup() -> dict[str, str]:
    teams = _static_teams()
    lookup: dict[str, str] = {}
    for key in ("abbreviation", "full_name", "nickname", "city"):
        for t in teams:
            value = str(t.get(key) or "").strip().lower()
            if value and value not in lookup:
                lookup[value] = str(t.get("abbreviation")).upper()
    return lookup


_TEAM_ABBR_LOOKUP: dict[str, str] | None = None


def _resolve_team_abbr(raw: object) -> str | None:
    global _TEAM_ABBR_LOOKUP
    s = str(raw or "").strip().lower()
    if not s:
        return None
    if _TEAM_ABBR_LOOKUP is None:
        _TEAM_ABBR_LOOKUP = _team_abbr_lookup()
    return _TEAM_ABBR_LOOKUP.get(s)

def _read(row: dict[str, Any], margin: float) -> str | None:
    if row.get("low_sample"):
        return None
    delta = row.get("padding_delta")
    if delta is None:
        return None
    if delta > 0:
        return (
            f"competitive MOV is {delta:g} pts lower than full-season MOV "
            f"(margin threshold {margin:g})")
    if delta < 0:
        return (
            f"competitive MOV is {abs(delta):g} pts higher than full-season "
            f"MOV (margin threshold {margin:g})")
    return (
        f"competitive MOV matches full-season MOV "
        f"(margin threshold {margin:g})")

@tool(description='Competitive MOV: what happens to a team\'s MOV when blowouts are dropped.\n\nteam: 3-letter abbrev, full name, nickname, city, or "league"/"" for\nall teams. season: "YYYY-YY" or "all" for every warehouse season\n(multi-season output is pooled across seasons, not a single\nteam-season -- see meta.season_note). season_type: regular (default),\nplayoffs, or all; matched against the actual distinct warehouse values\nbefore aggregating. NOTE: the default changed from "all" to "regular"\non 2026-09-10 so season-scoped queries no longer silently mix playoff\ngames in; pass "all" explicitly to include playoffs.\nblowout_margin: games with abs(plus_minus) above this are excluded from\nthe competitive set (clamped to [1, 40]). min_games: floor on\ncompetitive games; rows below it are flagged low_sample and carry\nnumbers with no interpretation. Warehouse only; plus_minus is each\nteam\'s own MOV per game.')
def get_competitive_ratings(
    team: str = "league",
    season: str | None = None,
    season_type: str = "regular",
    blowout_margin: float = 20,
    min_games: int = 10,
) -> dict[str, Any]:
    season = resolve_season(season)
    margin = clamp_blowout_margin(blowout_margin)
    try:
        floor = int(min_games)
    except (TypeError, ValueError):
        floor = 10
    floor = max(0, floor)
    want_all = (not str(team or "").strip()
                or str(team).strip().lower() == "league")
    abbr: str | None = None
    if not want_all:
        abbr = _resolve_team_abbr(team)
        if abbr is None:
            return {"tool": _TOOL_NAME, "ok": False,
                    "error": team_error_message(team)}
    season_raw = str(season or "").strip()
    if season_raw.lower() == "all" or not season_raw:
        seasons: list[str] | None = None
    else:
        seasons = [clamp_season(season_raw)]
    fetched, seasons, mapped, err = _fetch_scope(seasons, season_type, abbr)
    if err is not None:
        return {"tool": _TOOL_NAME, "ok": False, "error": err}
    if not fetched:
        detail = f"no games for {season_raw or 'league'}"
        if seasons is not None:
            detail = f"no games for {seasons[0]}"
        return {"tool": _TOOL_NAME, "ok": False, "error": detail}
    by_team = _movs_by_team(fetched)
    if not by_team:
        return {"tool": _TOOL_NAME, "ok": False,
                "error": "no usable MOV rows in scope"}
    type_split = dict(Counter(str(r[4] or "unknown") for r in fetched))
    season_scope, season_note = _season_scope_note(seasons)
    meta: dict[str, Any] = {
        "source": "warehouse",
        "seasons": seasons if seasons is not None else [],
        "season_scope": season_scope,
        "season_note": season_note,
        "season_type": mapped,
        "season_type_split": type_split,
        "blowout_margin": margin,
        "min_games": floor,
    }
    if want_all:
        rows: list[dict[str, Any]] = []
        for key in sorted(by_team):
            slot = by_team[key]
            row = summarize_team(key, slot["movs"], margin, floor)
            row["team_name"] = slot["name"]
            rows.append(row)
        rows.sort(key=lambda r: (r["padding_delta"] is None,
                                 -(r["padding_delta"] or 0.0)))
        low_n = sum(1 for r in rows if r["low_sample"])
        note = (f"{low_n} team(s) below the {floor}-game competitive "
                "floor; flagged low_sample with no interpretation."
                if low_n else "")
        return {"tool": _TOOL_NAME, "ok": True, "rows": rows,
                "note": note, "definition": _DEFINITION,
                "caveats": _CAVEATS, "meta": meta}
    assert abbr is not None
    slot = by_team.get(abbr)
    if slot is None:
        return {"tool": _TOOL_NAME, "ok": False,
                "error": f"no games for {abbr} in scope"}
    row = summarize_team(abbr, slot["movs"], margin, floor)
    row["team_name"] = slot["name"]
    read = _read(row, margin)
    note = _single_note(row, margin, floor)
    return {"tool": _TOOL_NAME, "ok": True, "rows": [row], "read": read,
            "note": note, "definition": _DEFINITION, "caveats": _CAVEATS,
            "meta": meta}

def _fetch_scope(seasons, season_type, abbr):
    from .. import store as _store

    try:
        con = _store.connect(read_only=True)
        try:
            tables = _warehouse_tables(con)
            if "silver_hist_gamelogs" not in tables:
                return None, seasons, None, ("warehouse is empty "
                                            "(silver_hist_gamelogs missing)")
            distinct = [r[0] for r in con.execute(
                "SELECT DISTINCT season_type "
                "FROM silver_hist_gamelogs").fetchall() if r[0]]
            mapped = map_season_type(season_type, distinct)
            if mapped is None:
                return None, seasons, None, (f"bad season_type: {season_type} "
                                            "(use regular, playoffs, or all)")
            q = ("SELECT game_id, team_abbreviation, team_name, "
                 "plus_minus, season_type, _season, wl "
                 "FROM silver_hist_gamelogs")
            clauses: list[str] = []
            params: list[object] = []
            if seasons is not None:
                clauses.append("_season = ?")
                params.append(seasons[0])
            if mapped != "all":
                clauses.append("season_type = ?")
                params.append(mapped)
            if abbr is not None:
                clauses.append("team_abbreviation = ?")
                params.append(abbr)
            if clauses:
                q += " WHERE " + " AND ".join(clauses)
            fetched = con.execute(q, params).fetchall()
            if seasons is None:
                seasons = sorted(
                    {r[0] for r in con.execute(
                        "SELECT DISTINCT _season "
                        "FROM silver_hist_gamelogs").fetchall() if r[0]})
            return fetched, seasons, mapped, None
        finally:
            con.close()
    except (duckdb.IOException, duckdb.ConnectionException, duckdb.Error):
        return None, seasons, None, ("warehouse temporarily unavailable "
                                    "(file lock contention); retry shortly")

def _movs_by_team(fetched) -> dict[str, dict[str, Any]]:
    by_team: dict[str, dict[str, Any]] = {}
    for _, tabbr, tname, mov, _st, _seas, _wl in fetched:
        if mov is None:
            continue
        key = str(tabbr or "").upper()
        if not key:
            continue
        slot = by_team.setdefault(
            key, {"name": str(tname or ""), "movs": []})
        try:
            slot["movs"].append(float(mov))
        except (TypeError, ValueError):
            continue
        if tname and not slot["name"]:
            slot["name"] = str(tname)
    return by_team

def _season_scope_note(seasons):
    n_seasons = len(seasons) if seasons else 0
    if n_seasons > 1:
        return "pooled", (f"pooled across {n_seasons} seasons "
                          f"({seasons[0]}-{seasons[-1]}), not a single team-season")
    if n_seasons == 1:
        return "single", f"single season {seasons[0]}"
    return "unknown", "no seasons in scope"

def _single_note(row, margin, floor) -> str:
    if row["gp_comp"] == 0:
        return (f"no competitive games at margin threshold {margin:g}; "
                "mov_comp and padding_delta are null")
    if row["low_sample"]:
        return (f"low-sample: {row['gp_comp']} competitive game(s), below "
                f"the {floor}-game floor; numbers reported with no "
                "interpretation")
    if (row["blowout_wins_share"] + row["blowout_losses_share"]) > 0.5:
        return ("over half of this team's games were excluded as blowouts; "
                "the 'competitive' set is a minority of the schedule")
    return ""
