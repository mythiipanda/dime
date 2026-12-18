from datetime import date as _date, datetime, timedelta as _td, timezone
import math
import re as _re
from typing import Any
import unicodedata as _ud

from langchain_core.tools import tool

from .._core import league_games_played_baseline
from ._helpers import _pkg, _warehouse_tables


@tool(description='Current rookie class leaderboard (first-year NBA players only).\n\nRookies are defined structurally: a player in the current-season\nstats table with NO row in any prior season (hist or warehouse).\nNever an age proxy, never historical seasons (F46: a "rookies 20+\nppg" query answered from 2023-24 listed Edwards/LaMelo/Wemby; the\nright answer was the current draft class, e.g. Cooper Flagg).\nstat is a per-game column: ppg, rpg, apg, spg, bpg, mpg.')
def get_rookie_leaders(stat: str = "ppg", min_value: float = 0,
                       min_gp: int = 10, limit: int = 15,
                       season: str | None = None) -> dict[str, Any]:
    pkg = _pkg()
    season = pkg.resolve_season(season)
    col = str(stat or "ppg").strip().upper()
    allowed = {"PPG", "RPG", "APG", "SPG", "BPG", "MPG",
               "FG_PCT", "FG3_PCT", "FT_PCT", "GP"}
    if col not in allowed:
        return {"tool": "get_rookie_leaders", "ok": False,
                "error": f"stat must be one of {sorted(allowed)}"}

    min_gp = max(5, min(int(min_gp), 82))
    sql = f"""
        SELECT PLAYER_ID, PLAYER, TEAM, AGE, GP, MPG, PPG, RPG, APG,
               SPG, BPG, FG_PCT, FG3_PCT, FT_PCT
        FROM silver_player_season
        WHERE _season = ? AND GP >= ? AND {col} >= ?
        ORDER BY {col} DESC
    """
    try:
        con = pkg.store.connect(read_only=True)
        try:
            cur_rows = con.execute(
                sql, [season, int(min_gp), float(min_value)]
            ).fetch_arrow_table().to_pylist()
            hist_names = {r[0] for r in con.execute(
                "SELECT DISTINCT player_name FROM "
                "silver_hist_player_seasons").fetchall()}
            hist_names |= {r[0] for r in con.execute(
                "SELECT DISTINCT PLAYER FROM silver_player_season "
                "WHERE _season <> ?", [season]).fetchall()}
        finally:
            con.close()
    except Exception as exc:
        return {"tool": "get_rookie_leaders", "ok": False,
                "error": f"warehouse read failed: {str(exc)[:160]}"}

    def _nkey(name: object) -> str:
        n = "".join(c for c in _ud.normalize("NFKD", str(name or ""))
                    if not _ud.combining(c)).lower()
        n = _re.sub(r"\s+(jr|sr|ii|iii|iv|v)\.?$", "", n).strip()
        return _re.sub(r"[^a-z ]", "", n).strip()

    hist_keys = {_nkey(n) for n in hist_names}
    rows = [r for r in cur_rows
            if _nkey(r.get("PLAYER")) not in hist_keys][:int(limit)]
    return {
        "tool": "get_rookie_leaders", "ok": True, "rows": rows,
        "meta": {
            "season": season,
            "source": ("warehouse silver_player_season plus prior-season "
                       "silver player populations"),
            "method": ("filter to first NBA season by excluding every player "
                       "name present in any prior warehouse season, then rank "
                       f"descending by {col}"),
            "method_kind": "derived",
            "stat": col,
            "stat_unit": ("fraction_0_1" if col in {"FG_PCT", "FG3_PCT", "FT_PCT"}
                          else "games" if col == "GP"
                          else "per_game"),
            "rookie_definition": (
                "first NBA season: no player row in any prior season"),
            "floors": f"GP >= {int(min_gp)}, {col} >= {float(min_value)}",
            "note": "current draft class only; never an age proxy"},
    }


_LINEUP_SORT = {
    "net": ("NET_RATING", True),
    "best": ("NET_RATING", True),
    "best_net": ("NET_RATING", True),
    "worst": ("NET_RATING", False),
    "worst_net": ("NET_RATING", False),
    "minutes": ("MIN", True),
    "most_minutes": ("MIN", True),
    "defense": ("DEF_RATING", False),
    "defensive": ("DEF_RATING", False),
    "best_defense": ("DEF_RATING", False),
    "best_defensive": ("DEF_RATING", False),
    "def": ("DEF_RATING", False),
    "def_rating": ("DEF_RATING", False),
    "best_def_rating": ("DEF_RATING", False),
    "worst_defense": ("DEF_RATING", True),
    "worst_def_rating": ("DEF_RATING", True),
    "offense": ("OFF_RATING", True),
    "offensive": ("OFF_RATING", True),
    "best_offense": ("OFF_RATING", True),
    "best_offensive": ("OFF_RATING", True),
    "off": ("OFF_RATING", True),
    "off_rating": ("OFF_RATING", True),
    "best_off_rating": ("OFF_RATING", True),
    "worst_offense": ("OFF_RATING", False),
    "worst_off_rating": ("OFF_RATING", False),
    "pace": ("PACE", True),
    "fastest": ("PACE", True),
    "slowest": ("PACE", False),
}


@tool(description="League-wide five-man lineup leaderboard.\n\nOFF_RATING, DEF_RATING, NET_RATING and PACE are official\nper-100-possessions ratings; MIN, GP and PLUS_MINUS are raw totals.\nsort picks the ranking axis: 'net' best net rating first (default),\n'worst' worst net rating first, 'minutes' most minutes first — use\n'worst' for bottom/worst-offender asks and 'minutes' for most-used\nunit rankings.\nA minimum-minutes floor (default 100) is ALWAYS applied and\nstated: a +3 in 4 minutes is a junk slice and never tops the\nboard (F50). For an in-progress regular season the floor is scaled\nby team games played, never below 25 minutes; meta states the\nrequested and effective floors.\nPLAYOFF asks: pass playoffs=true AND season set to the season the\nplayoffs concluded — the 2025 playoffs are season '2024-25', the\n2024 playoffs are '2023-24'. Playoff units log far fewer minutes,\nso lower min_minutes to the asked floor (playoff boards typically\nuse 25-60). Without playoffs=true you get regular-season lineups\neven when the ask says playoffs.\nFor a player on-versus-off split (not units) use get_on_off or\nget_on_off_leaders.")
def get_lineup_leaders(min_minutes: int = 100, limit: int = 10,
                       season: str | None = None, playoffs: bool = False,
                       sort: str = "net") -> dict[str, Any]:
    pkg = _pkg()
    season = pkg.resolve_season(season)
    requested_minutes = max(25, min(float(min_minutes), 5000))
    effective_minutes = requested_minutes
    sort_key = str(sort or "net").lower()
    if sort_key not in _LINEUP_SORT:
        return {"tool": "get_lineup_leaders", "ok": False,
                "error": (f"unknown sort '{sort}': valid sorts are "
                          + ", ".join(sorted(_LINEUP_SORT))
                          + " — the sort picks the ranking axis and a wrong "
                          "board is worse than no board, so nothing is "
                          "returned rather than a silent default")}
    sort_col, sort_desc = _LINEUP_SORT[sort_key]
    order = f"{sort_col} {'DESC' if sort_desc else 'ASC'} NULLS LAST"
    current_sql = f"""
        WITH merged AS (
            SELECT GROUP_ID, TEAM_ABBREVIATION, GROUP_NAME,
                   MAX(GP) AS GP, MAX(MIN) AS MIN,
                   MAX(PLUS_MINUS) AS PLUS_MINUS,
                   MAX(OFF_RATING) AS OFF_RATING,
                   MAX(DEF_RATING) AS DEF_RATING,
                   MAX(NET_RATING) AS NET_RATING,
                   MAX(PACE) AS PACE
            FROM silver_lineups
            WHERE _season = ?
            GROUP BY GROUP_ID, TEAM_ABBREVIATION, GROUP_NAME
        )
        SELECT TEAM_ABBREVIATION, GROUP_NAME, GP,
               ROUND(MIN, 1) AS MIN, PLUS_MINUS,
               OFF_RATING, DEF_RATING, NET_RATING, PACE
        FROM merged
        WHERE MIN >= ?
        ORDER BY {order}
        LIMIT ?
    """
    hist_sql = f"""
        SELECT b.team_abbreviation AS TEAM_ABBREVIATION,
               b.group_name AS GROUP_NAME, b.gp AS GP,
               ROUND(b.min, 1) AS MIN, b.plus_minus AS PLUS_MINUS,
               a.off_rating AS OFF_RATING,
               a.def_rating AS DEF_RATING,
               a.net_rating AS NET_RATING,
               a.pace AS PACE
        FROM silver_hist_lineups b
        JOIN silver_hist_lineups a
          ON a.group_id = b.group_id AND a._season = b._season
         AND a.season_type = b.season_type
         AND a.per_mode = b.per_mode
         AND a.measure_type = 'advanced'
        WHERE b._season = ? AND b.min >= ?
          AND b.season_type = ?
          AND b.measure_type = 'base' AND b.per_mode = 'totals'
        ORDER BY {order}
        LIMIT ?
    """

    def current_rows(con, floor):
        return con.execute(
            current_sql, [season, float(floor), int(limit) * 2]
        ).fetch_arrow_table().to_pylist()

    def historical_rows(con, floor):
        return con.execute(
            hist_sql,
            [season, float(floor), 'playoffs' if playoffs else 'regular-season',
             int(limit) * 2],
        ).fetch_arrow_table().to_pylist()

    games_played = None
    in_progress = not playoffs and not pkg.season_static(season)
    if in_progress:
        baseline = league_games_played_baseline(season)
        if baseline:
            games_played = min(82, int(baseline))
            scaled = math.ceil(requested_minutes * games_played / 82.0)
            effective_minutes = max(
                25.0, min(requested_minutes, float(scaled)))
    try:
        con = pkg.store.connect(read_only=True)
        try:
            raw = []
            hist = False
            prefer_hist = playoffs or pkg.season_static(season)
            if prefer_hist:
                raw = historical_rows(con, effective_minutes)
                hist = bool(raw)
            if not raw:
                raw = current_rows(con, effective_minutes)
            if not raw and not prefer_hist:
                raw = historical_rows(con, effective_minutes)
                hist = bool(raw)
        finally:
            con.close()
    except Exception as exc:
        return {"tool": "get_lineup_leaders", "ok": False,
                "error": f"warehouse read failed: {str(exc)[:160]}"}
    seen = set()
    rows = []
    for r in raw:
        key = (r.get("TEAM_ABBREVIATION"), r.get("GROUP_NAME"))
        if key in seen:
            continue
        seen.add(key)
        rows.append(r)
        if len(rows) >= int(limit):
            break
    meta = {
        "season": season,
        "formula": ("NET_RATING/OFF_RATING/DEF_RATING/PACE are official "
                    "per-100-possessions ratings; MIN, GP, PLUS_MINUS are "
                    "raw totals"),
        "sort": f"{sort if str(sort or '').lower() in _LINEUP_SORT else 'net'}",
        "floor": f"MIN >= {effective_minutes:g} (stated volume floor; "
                 "small-sample units are excluded, F50)"}
    if in_progress and games_played:
        meta["season_in_progress"] = True
        meta["league_games_played_baseline"] = games_played
    if effective_minutes != requested_minutes:
        meta["requested_floor"] = f"MIN >= {requested_minutes:g}"
        meta["floor_scaling"] = (
            f"in-progress season: floor scaled by {games_played}/82 "
            "team games played")
    if hist:
        meta["coverage"] = "historical_lineups"
    if not rows:
        hint = ""
        if playoffs:
            hint = (" For playoff asks season must be the season the "
                    "playoffs concluded: the 2025 playoffs are season "
                    "'2024-25' — retry with season='2024-25' if you "
                    "passed a different season.")
        return {"tool": "get_lineup_leaders", "ok": False,
                "error": (f"No lineup data on file for {season} at "
                          f"MIN >= {effective_minutes:g}; lineups cover "
                          f"2009-10 through the current season. Try a lower "
                          f"minutes floor for short seasons." + hint)}
    return {"tool": "get_lineup_leaders", "ok": True, "rows": rows,
            "meta": meta}


def _ensure_leaderboard_snapshots(con: Any) -> None:
    con.execute(
        """CREATE TABLE IF NOT EXISTS leaderboard_snapshots(
        snapshot_date VARCHAR, player VARCHAR, team VARCHAR,
        pts INTEGER, rank INTEGER, player_id BIGINT)"""
    )
    cols = {r[0].lower() for r in con.execute(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_name = 'leaderboard_snapshots'").fetchall()}
    if "season" not in cols:
        con.execute("ALTER TABLE leaderboard_snapshots ADD COLUMN season VARCHAR")
    if "player_id" not in cols:
        con.execute("ALTER TABLE leaderboard_snapshots ADD COLUMN player_id BIGINT")

    con.execute(
        "UPDATE leaderboard_snapshots SET season = ? WHERE season IS NULL",
        [_pkg().last_completed_season()],
    )


@tool(description="Capture today's top-50 scoring leaderboard. Idempotent per date.")
def snapshot_leaderboard(season: str | None = None) -> dict[str, Any]:
    pkg = _pkg()
    season = str(pkg.resolve_season(season) or "").strip() or pkg.resolve_season(None)
    today = datetime.now(timezone.utc).date().isoformat()
    try:
        con = pkg.store.connect(read_only=False)
    except Exception as exc:
        return {"tool": "snapshot_leaderboard", "ok": False,
                "error": f"warehouse not writable in this runtime: {exc}"}
    try:
        with pkg.store.write_guard():
            _ensure_leaderboard_snapshots(con)
            hit = con.execute(
                """SELECT COUNT(*) FROM leaderboard_snapshots
                WHERE snapshot_date = ? AND season = ?""",
                [today, season],
            ).fetchone()
            if hit and hit[0]:
                return {"tool": "snapshot_leaderboard", "ok": True,
                        "rows": {"snapshot_date": today,
                                 "captured": int(hit[0]), "added": False},
                        "meta": {"source": "leaderboard_snapshots",
                                 "season": season}}
            leaders = con.execute(
                """SELECT PLAYER_ID, PLAYER, TEAM, PTS, RANK FROM silver_leaders_pts
                WHERE _season = ? ORDER BY RANK ASC LIMIT 50""",
                [season],
            ).fetchall()
            if not leaders:
                return {"tool": "snapshot_leaderboard", "ok": False,
                        "error": f"no scoring leaders for {season}"}
            con.execute(
                "DELETE FROM leaderboard_snapshots WHERE snapshot_date = ? AND season = ?",
                [today, season],
            )
            for player_id, player, team, pts, rank in leaders:
                con.execute(
                    "INSERT INTO leaderboard_snapshots (snapshot_date, "
                    "player, team, pts, rank, season, player_id) VALUES (?,?,?,?,?,?,?)",
                    [today, player, team, pts, rank, season, player_id],
                )
            captured = len(leaders)
    finally:
        con.close()
    return {"tool": "snapshot_leaderboard", "ok": True,
            "rows": {"snapshot_date": today, "captured": captured,
                     "added": True},
            "meta": {"source": "leaderboard_snapshots", "season": season}}


def _gamelog_reconstructed_deltas(con: Any, season: str, days: int) -> dict[str, Any] | None:
    tables = _warehouse_tables(con)
    if "silver_player_gamelogs" not in tables:
        return None
    try:
        latest_row = con.execute(
            """SELECT MAX(strptime(GAME_DATE, '%b %d, %Y')::DATE) FROM silver_player_gamelogs
            WHERE _season = ?""",
            [season]).fetchone()
    except Exception:
        return None
    if not latest_row or not latest_row[0]:
        return None
    latest = latest_row[0]
    if not isinstance(latest, _date):
        try:
            latest = _date.fromisoformat(str(latest)[:10])
        except ValueError:
            return None
    base = latest - _td(days=days)

    def totals(cutoff: _date) -> dict[int, int]:
        rows = con.execute(
            """SELECT Player_ID, SUM(PTS) FROM silver_player_gamelogs
            WHERE _season = ? AND strptime(GAME_DATE, '%b %d, %Y')::DATE <= ?
            GROUP BY Player_ID""",
            [season, cutoff.isoformat()]).fetchall()
        return {int(pid): int(pts or 0) for pid, pts in rows if pid is not None}

    now_totals = totals(latest)
    base_totals = totals(base)
    if not now_totals or not base_totals:
        return None
    names: dict[int, tuple[str, str]] = {}
    if "silver_player_season" in tables:
        for pid, player, team in con.execute(
                "SELECT PLAYER_ID, PLAYER, TEAM FROM silver_player_season WHERE _season = ?",
                [season]).fetchall():
            if pid is not None:
                names[int(pid)] = (str(player or ""), str(team or ""))

    def ranked(totals_map: dict[int, int]) -> list[tuple[int, int]]:
        ordered = sorted(totals_map.items(),
                         key=lambda kv: (-kv[1], str(names.get(kv[0], ("", ""))[0]).casefold(), kv[0]))
        return [(pid, index + 1) for index, (pid, _pts) in enumerate(ordered)]

    now_ranks = dict(ranked(now_totals))
    base_ranks = dict(ranked(base_totals))
    top = sorted(now_ranks.items(), key=lambda kv: kv[1])[:50]
    climbers, fallers, new_entries = [], [], []
    for pid, rank in top:
        player, team = names.get(pid, (str(pid), ""))
        pts = now_totals.get(pid, 0)
        old_rank = base_ranks.get(pid)
        if old_rank is None or old_rank > 50:
            new_entries.append({"player": player, "player_id": pid,
                                "team": team, "pts": pts, "rank": rank})
            continue
        change = old_rank - rank
        if change > 0:
            climbers.append({"player": player, "player_id": pid, "team": team,
                             "rank_base": old_rank, "rank_now": rank,
                             "rank_change": change,
                             "pts_base": base_totals.get(pid, 0), "pts_now": pts,
                             "pts_change": pts - base_totals.get(pid, 0)})
        elif change < 0:
            fallers.append({"player": player, "player_id": pid, "team": team,
                            "rank_base": old_rank, "rank_now": rank,
                            "rank_change": change,
                            "pts_base": base_totals.get(pid, 0), "pts_now": pts,
                            "pts_change": pts - base_totals.get(pid, 0)})
    climbers.sort(key=lambda d: (-d["rank_change"], str(d["player"]).casefold()))
    fallers.sort(key=lambda d: (d["rank_change"], str(d["player"]).casefold()))
    new_entries.sort(key=lambda d: (d["rank"], str(d["player"]).casefold()))
    return {"tool": "get_leaderboard_deltas", "ok": True,
            "rows": {"climbers": climbers, "fallers": fallers,
                     "new_entries": new_entries},
            "meta": {"source": "player_gamelogs", "season": season,
                     "current_date": latest.isoformat(), "base_date": base.isoformat(),
                     "days_requested": days, "days_actual": days,
                     "reconstructed": True}}


@tool(description='Scoring leaderboard movers: latest snapshot vs the one from days ago.')

def get_leaderboard_deltas(season: str | None = None, days: int = 7) -> dict[str, Any]:
    pkg = _pkg()
    season = str(pkg.resolve_season(season) or "").strip() or pkg.resolve_season(None)
    try:
        days = max(1, int(days or 7))
    except (TypeError, ValueError):
        days = 7
    con = pkg.store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        if "leaderboard_snapshots" not in tables:
            reconstructed = _gamelog_reconstructed_deltas(con, season, days)
            if reconstructed is not None:
                return reconstructed
            return {"tool": "get_leaderboard_deltas", "ok": False,
                    "error": "not enough snapshots \u2014 run snapshot_leaderboard daily"}
        dates = [r[0] for r in con.execute(
            """SELECT DISTINCT snapshot_date FROM leaderboard_snapshots
            WHERE season = ? ORDER BY snapshot_date DESC""",
            [season]).fetchall()]
        if len(dates) < 2:
            reconstructed = _gamelog_reconstructed_deltas(con, season, days)
            if reconstructed is not None:
                return reconstructed
            return {"tool": "get_leaderboard_deltas", "ok": False,
                    "error": "not enough snapshots \u2014 run snapshot_leaderboard daily"}
        latest = dates[0]
        try:
            cutoff = _date.fromisoformat(str(latest)) - _td(days=days)
            base = next((d for d in dates[1:]
                         if _date.fromisoformat(str(d)) <= cutoff), dates[-1])
        except (TypeError, ValueError):
            base = dates[-1]
        snap_cols = {str(r[0]).lower() for r in con.execute(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_name = 'leaderboard_snapshots'").fetchall()}
        id_select = "player_id" if "player_id" in snap_cols else "NULL AS player_id"
        now_rows = con.execute(
            f"""SELECT player, team, pts, rank, {id_select} FROM leaderboard_snapshots
            WHERE snapshot_date = ? AND season = ?""",
            [latest, season],
        ).fetchall()
        base_rows = con.execute(
            f"""SELECT player, team, pts, rank, {id_select} FROM leaderboard_snapshots
            WHERE snapshot_date = ? AND season = ?""",
            [base, season],
        ).fetchall()
    finally:
        con.close()
    now = {str(r[0]).lower(): r for r in now_rows}
    was = {str(r[0]).lower(): r for r in base_rows}
    climbers, fallers, new_entries = [], [], []
    for key, (player, team, pts, rank, player_id) in now.items():
        old = was.get(key)
        if old is None:
            new_entries.append({"player": player, "player_id": player_id,
                                "team": team, "pts": pts, "rank": rank})
            continue
        change = (old[3] or 0) - (rank or 0)
        if change > 0:
            climbers.append({"player": player, "player_id": player_id,
                             "team": team,
                             "rank_base": old[3], "rank_now": rank,
                             "rank_change": change,
                             "pts_base": old[2], "pts_now": pts,
                             "pts_change": (pts or 0) - (old[2] or 0)})
        elif change < 0:
            fallers.append({"player": player, "player_id": player_id,
                            "team": team,
                            "rank_base": old[3], "rank_now": rank,
                            "rank_change": change,
                            "pts_base": old[2], "pts_now": pts,
                            "pts_change": (pts or 0) - (old[2] or 0)})
    climbers.sort(key=lambda d: (-(d["rank_change"] or 0),
                                 str(d["player"] or "").casefold(),
                                 str(d["player"] or "")))
    fallers.sort(key=lambda d: ((d["rank_change"] or 0),
                                str(d["player"] or "").casefold(),
                                str(d["player"] or "")))
    new_entries.sort(key=lambda d: ((d["rank"] or 999),
                                    str(d["player"] or "").casefold(),
                                    str(d["player"] or "")))
    try:
        span = (_date.fromisoformat(str(latest))
                - _date.fromisoformat(str(base))).days
    except (TypeError, ValueError):
        span = 0
    return {"tool": "get_leaderboard_deltas", "ok": True,
            "rows": {"climbers": climbers, "fallers": fallers,
                     "new_entries": new_entries},
            "meta": {"source": "leaderboard_snapshots", "season": season,
                     "current_date": latest, "base_date": base,
                     "days_requested": days, "days_actual": span}}
