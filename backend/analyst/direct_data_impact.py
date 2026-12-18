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
