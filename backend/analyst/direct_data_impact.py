def _tables(con) -> set:
    return {row[0] for row in con.execute("SHOW TABLES").fetchall()}



def floorprint_lookup(con, season: str, pids: list[int]) -> dict:
    if not pids or 'silver_player_impact' not in _tables(con):
        return {}
    marks = ', '.join(['?'] * len(pids))
    try:
        rows = con.execute(
            'SELECT player_id, floorprint, floorprint_offense, floorprint_defense, '
            'floorprint_box, floorprint_lineup, lineup_reliability, lineup_component_source, '
            'minutes, possessions FROM silver_player_impact WHERE _season = ? '
            f'AND player_id IN ({marks})',
            [season, *pids]).fetchall()
    except Exception:
        return {}
    keys = ['floorprint', 'floorprint_offense', 'floorprint_defense', 'floorprint_box',
            'floorprint_lineup', 'lineup_reliability', 'lineup_component_source',
            'minutes', 'possessions']
    return {int(row[0]): dict(zip(keys, row[1:])) for row in rows if row[0] is not None}

def rotation_tier_players(rows: dict) -> list[dict]:
    tiers = rows.get('tiers') if isinstance(rows, dict) else None
    if not isinstance(tiers, dict):
        return []
    return [player for key in ('core', 'bench', 'fringe') for player in (tiers.get(key) or []) if isinstance(player, dict)]

def attach_rotation_floorprint(sections: dict, season: str) -> None:
    rows = sections.get('rotation', {}).get('rows')
    players = rotation_tier_players(rows)
    pids = []
    for player in players:
        try:
            pids.append(int(player.get('PLAYER_ID')))
        except (TypeError, ValueError):
            continue
    if not pids:
        return
    try:
        from shared import store
        con = store.connect(read_only=True)
    except Exception:
        return
    try:
        impact = floorprint_lookup(con, str(season), pids)
    except Exception:
        impact = {}
    finally:
        con.close()
    attached = False
    for player in players:
        try:
            fields = impact.get(int(player.get('PLAYER_ID')))
        except (TypeError, ValueError):
            fields = None
        if fields:
            player.update(fields)
            attached = True
    if attached:
        sections['rotation']['source'] = 'silver_player_season + silver_player_impact'

def compare_impact(con, pid: int, season: str, name: str = "") -> dict:
    from analyst.direct_data import _compare_as_of, _hist_year
    tables = _tables(con)
    if "silver_rapm" in tables:
        cite = {"table": "silver_rapm", "as_of": _compare_as_of(con, "silver_rapm")}
        row = con.execute(
            "SELECT rapm, possessions FROM silver_rapm WHERE player_id = ? AND _season = ? LIMIT 1",
            [pid, season]).fetchone()
        if row:
            rank = con.execute(
                "SELECT COUNT(*) + 1 FROM silver_rapm WHERE _season = ? AND rapm > ?",
                [season, row[0]]).fetchone()[0]
            of = con.execute("SELECT COUNT(*) FROM silver_rapm WHERE _season = ?", [season]).fetchone()[0]
            return {"ok": True, "metric": "rapm", "rapm": float(row[0]), "possessions": int(row[1]), "rank": int(rank), "of": int(of), "season": season, "provenance": cite}
        latest = con.execute("SELECT MAX(_season) FROM silver_rapm").fetchone()[0]
        if latest and season >= str(latest):
            return {"ok": False, "error": f"no impact row for {season}", "coverage": {"status": "no_data", "note": f"no impact data for {season} — rapm covers through {latest}", "latest_season": str(latest)}, "provenance": cite}
    if "silver_raptor_player" not in tables:
        return {"ok": False, "error": "silver_raptor_player not in warehouse"}
    from shared.contracts import player_name_key_sql
    cite = {"table": "silver_raptor_player", "as_of": _compare_as_of(con, "silver_raptor_player")}
    end_year = _hist_year(season) + 1
    key = player_name_key_sql("PLAYER_NAME")
    row = con.execute(
        f"SELECT RAPTOR_TOTAL, WAR_TOTAL, MP FROM silver_raptor_player WHERE {key} = {player_name_key_sql('?')} AND SEASON = ? LIMIT 1",
        [name, end_year]).fetchone()
    if not row:
        latest_end = con.execute("SELECT MAX(SEASON) FROM silver_raptor_player").fetchone()[0]
        latest_season = f"{int(latest_end) - 1}-{str(latest_end)[-2:]}" if latest_end else None
        return {"ok": False, "error": f"no impact row for {season}", "coverage": {"status": "no_data", "note": f"no impact data for {season} — raptor covers completed seasons through {latest_season}", "latest_season": latest_season}, "provenance": cite}
    total = float(row[0])
    rank = con.execute(
        "SELECT COUNT(*) + 1 FROM silver_raptor_player WHERE SEASON = ? AND RAPTOR_TOTAL > ?",
        [end_year, row[0]]).fetchone()[0]
    of = con.execute("SELECT COUNT(*) FROM silver_raptor_player WHERE SEASON = ?", [end_year]).fetchone()[0]
    return {"ok": True, "metric": "raptor", "raptor_total": total, "war_total": float(row[1]), "mp": float(row[2]), "rank": int(rank), "of": int(of), "provenance": cite}

def _compare_tables(con) -> set:
    return {row[0] for row in con.execute("SHOW TABLES").fetchall()}

def _compare_as_of(con, table: str):
    try:
        value = con.execute(f"SELECT MAX(_fetched_at) FROM {table}").fetchone()[0]
        return str(value) if value is not None else None
    except Exception:
        return None

def _compare_name(con, pid: int) -> str:
    try:
        row = con.execute("SELECT player_name FROM silver_hist_player_seasons WHERE player_id = ? ORDER BY season DESC LIMIT 1", [pid]).fetchone()
        if row and row[0]:
            return str(row[0])
    except Exception:
        pass
    try:
        row = con.execute("SELECT PLAYER FROM silver_player_season WHERE PLAYER_ID = ? LIMIT 1", [pid]).fetchone()
        if row and row[0]:
            return str(row[0])
    except Exception:
        pass
    try:
        from nba_api.stats.static import players as _sp
        info = _sp.find_player_by_id(pid)
        if info and info.get("full_name"):
            return str(info["full_name"])
    except Exception:
        pass
    return str(pid)

def _hist_year(season: str) -> int:
    try:
        return int(str(season).split("-")[0])
    except Exception:
        return 0

def _compare_season_line(con, pid: int, season: str) -> dict:
    tables = _compare_tables(con)
    if "silver_hist_player_seasons" not in tables:
        return {"ok": False, "error": "silver_hist_player_seasons not in warehouse"}
    year = _hist_year(season) + 1
    impact = floorprint_lookup(con, season, [pid]).get(pid, {})
    row = con.execute(
        """SELECT season, age, team_abbreviation, gp, min, pts, reb, ast, stl, blk,
                  fg_pct, fg3_pct, ft_pct, ts_pct, efg_pct, usg_pct, off_rating, def_rating, net_rating
           FROM silver_hist_player_seasons WHERE player_id = ? AND season = ? LIMIT 1""",
        [pid, year]).fetchone()
    keys = ["season", "age", "team", "gp", "mpg", "ppg", "rpg", "apg", "spg", "bpg", "fg_pct", "fg3_pct", "ft_pct", "ts_pct", "efg_pct", "usg_pct", "off_rating", "def_rating", "net_rating"]
    if row:
        line = dict(zip(keys, row))
        line.update(impact)
        table = "silver_hist_player_seasons + silver_player_impact" if impact else "silver_hist_player_seasons"
        return {"ok": True, "row": line, "provenance": {"table": table, "as_of": _compare_as_of(con, "silver_hist_player_seasons")}}
    if "silver_player_season" in tables:
        current = con.execute(
            """SELECT AGE, TEAM, GP, MPG, PPG, RPG, APG, SPG, BPG, FG_PCT, FG3_PCT, FT_PCT, TS_PCT
               FROM silver_player_season WHERE PLAYER_ID = ? AND _season = ? LIMIT 1""",
            [pid, season]).fetchone()
        if current:
            values = [year, *current, None, None, None, None, None]
            line = dict(zip(keys, values))
            line.update(impact)
            table = "silver_player_season + silver_player_impact" if impact else "silver_player_season"
            return {"ok": True, "row": line, "provenance": {"table": table, "as_of": _compare_as_of(con, "silver_player_season")}}
    return {"ok": False, "error": f"no season line for {season}", "provenance": {"table": "silver_hist_player_seasons", "as_of": _compare_as_of(con, "silver_hist_player_seasons")}}

def _compare_zones(con, pid: int, season: str) -> dict:
    if "silver_shots" not in _compare_tables(con):
        return {"ok": False, "error": "silver_shots not in warehouse"}
    cite = {"table": "silver_shots", "as_of": _compare_as_of(con, "silver_shots")}
    region = "SHOT_ZONE_BASIC || '|' || (CASE WHEN SHOT_ZONE_AREA LIKE 'Left%' THEN 'L' WHEN SHOT_ZONE_AREA LIKE 'Right%' THEN 'R' ELSE 'C' END)"
    rows = con.execute(
        f"""SELECT {region} AS region, SHOT_ZONE_BASIC AS zone, AVG(LOC_X) / 10.0 AS x, AVG(LOC_Y) / 10.0 AS y,
                  COUNT(*) AS att, SUM(CASE WHEN SHOT_MADE_FLAG = '1' THEN 1 ELSE 0 END) AS makes
           FROM silver_shots WHERE PLAYER_ID = ? AND _season = ? AND SHOT_ZONE_BASIC IS NOT NULL
           AND substr(GAME_ID, 1, 3) = '002'
           GROUP BY 1, 2""", [pid, season]).fetchall()
    if not rows:
        return {"ok": False, "error": f"no shots for {season}", "provenance": cite}
    league = {r[0]: (r[1], r[2]) for r in con.execute(
        f"""SELECT {region}, COUNT(*), SUM(CASE WHEN SHOT_MADE_FLAG = '1' THEN 1 ELSE 0 END)
           FROM silver_shots WHERE _season = ? AND SHOT_ZONE_BASIC IS NOT NULL
           AND substr(GAME_ID, 1, 3) = '002' GROUP BY 1""",
        [season]).fetchall()}
    zones = []
    from shared.tools.shots.zones import ZONE_LABEL_MAP
    for region_key, zone, x, y, att, makes in rows:
        att = int(att)
        makes = int(makes or 0)
        pct = round(100.0 * makes / att, 1)
        lg_att, lg_makes = league.get(str(region_key), (0, 0))
        league_pct = round(100.0 * int(lg_makes) / int(lg_att), 1) if int(lg_att) else None
        area = str(region_key).partition("|")[2]
        side = "L" if area == "L" or area.startswith("Left") else "R" if area == "R" or area.startswith("Right") else "C"
        zone_key = ZONE_LABEL_MAP.get(str(zone), str(zone))
        zones.append({"zone": zone_key, "label": f"{zone_key}-{side}", "x": round(float(x or 0), 1), "y": round(float(y or 0), 1),
                      "att": att, "makes": makes, "pct": pct, "league_pct": league_pct,
                      "delta_pp": round(pct - league_pct, 1) if league_pct is not None else None})
    zones.sort(key=lambda row: -row["att"])
    return {"ok": True, "zones": zones, "provenance": cite}

def _compare_contract(con, pid: int, name: str) -> dict:
    if "silver_cap_players" not in _compare_tables(con):
        return {"ok": False, "error": "silver_cap_players not in warehouse"}
    from shared.contracts import player_name_key_sql
    cite = {"table": "silver_cap_players", "as_of": _compare_as_of(con, "silver_cap_players")}
    row = con.execute(
        f"""SELECT team, salary, contract_type, guaranteed, player_option, team_option
           FROM silver_cap_players WHERE {player_name_key_sql('player')} = {player_name_key_sql('?')} ORDER BY _season DESC LIMIT 1""",
        [name]).fetchone()
    if not row:
        return {"ok": False, "error": "no cap row for player", "provenance": cite}
    return {"ok": True, "row": {"team": row[0], "salary": row[1], "contract_type": row[2], "guaranteed": row[3],
                                "player_option": row[4], "team_option": row[5]},
            "season": con.execute("SELECT MAX(_season) FROM silver_cap_players").fetchone()[0],
            "provenance": cite}

def _compare_arc(con, pid: int) -> dict:
    tables = _compare_tables(con)
    if "silver_hist_player_seasons" not in tables:
        return {"ok": False, "error": "silver_hist_player_seasons not in warehouse"}
    rows = con.execute(
        """SELECT season, age, gp, pts, ts_pct, usg_pct FROM silver_hist_player_seasons
           WHERE player_id = ? ORDER BY season""", [pid]).fetchall()
    if not rows:
        return {"ok": False, "error": "no career rows", "provenance": {"table": "silver_hist_player_seasons", "as_of": _compare_as_of(con, "silver_hist_player_seasons")}}
    arc = [{"season": int(r[0]), "age": float(r[1]) if r[1] is not None else None, "gp": int(r[2]),
            "pts": float(r[3]), "ts_pct": float(r[4]) if r[4] is not None else None, "usg_pct": float(r[5]) if r[5] is not None else None} for r in rows]
    if "silver_player_season" in tables:
        current_rows = con.execute(
            """SELECT _season, AGE, GP, PPG, TS_PCT FROM silver_player_season
               WHERE PLAYER_ID = ? ORDER BY _season""", [pid]).fetchall()
        seen = {row["season"] for row in arc}
        for season, age, gp, pts, ts_pct in current_rows:
            end_year = _hist_year(str(season)) + 1
            if end_year in seen:
                continue
            arc.append({"season": end_year, "age": float(age) if age is not None else None, "gp": int(gp or 0),
                        "pts": float(pts) if pts is not None else None, "ts_pct": float(ts_pct) if ts_pct is not None else None, "usg_pct": None})
        arc.sort(key=lambda row: row["season"])
    provenance_table = "silver_hist_player_seasons + silver_player_season" if "silver_player_season" in tables else "silver_hist_player_seasons"
    return {"ok": True, "rows": arc,
            "provenance": {"table": provenance_table, "as_of": _compare_as_of(con, "silver_hist_player_seasons")}}
