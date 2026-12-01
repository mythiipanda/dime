from pathlib import Path

TEAM_PTS_ABS_TOL = 10.0
MIN_REL_TOL = 0.02
POSS_REL_TOL = 0.05


def _season_label_int(season_year: int) -> str:
    return f"{season_year - 1}-{season_year % 100:02d}"


def _has_cols(con, table: str, cols: set) -> bool:
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if table not in present:
        return False
    have = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
    return cols <= have


def check_player_pts_consistency(con) -> list[str]:
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_hist_player_seasons" not in present or "silver_player_gamelogs" not in present:
        return []
    if not _has_cols(con, "silver_player_gamelogs", {"Game_ID", "PTS", "Player_ID"}):
        return []
    rows = con.execute(
        """
        WITH gl AS (
            SELECT Player_ID, _season, SUM(PTS) AS gl_pts
            FROM silver_player_gamelogs
            WHERE SUBSTR(Game_ID, 1, 3) = '002'
            GROUP BY 1, 2
        ),
        st AS (
            SELECT player_id, season, SUM(pts * gp) AS st_pts
            FROM silver_hist_player_seasons
            GROUP BY 1, 2
        )
        SELECT gl.Player_ID, gl._season, gl.gl_pts, st.st_pts
        FROM gl JOIN st ON st.player_id = gl.Player_ID AND st.season = CAST(SUBSTR(gl._season, 1, 4) AS INT) + 1
        WHERE st.st_pts >= 100
          AND ABS(gl.gl_pts - st.st_pts) / GREATEST(ABS(st.st_pts), 1.0) > ?
        """ , [MIN_REL_TOL]).fetchall()
    return [f"player {r[0]} {r[1]}: gamelog pts {r[2]} vs season total {r[3]}" for r in rows]


def check_player_min_consistency(con) -> list[str]:
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_hist_player_seasons" not in present or "silver_player_gamelogs" not in present:
        return []
    if not _has_cols(con, "silver_player_gamelogs", {"Game_ID", "MIN", "Player_ID"}):
        return []
    rows = con.execute(
        """
        WITH gl AS (
            SELECT Player_ID, _season, SUM(MIN) AS gl_min
            FROM silver_player_gamelogs
            WHERE SUBSTR(Game_ID, 1, 3) = '002'
            GROUP BY 1, 2
        ),
        st AS (
            SELECT player_id, season, SUM(min * gp) AS st_min, SUM(gp) AS st_gp
            FROM silver_hist_player_seasons
            GROUP BY 1, 2
        )
        SELECT gl.Player_ID, gl._season, gl.gl_min, st.st_min
        FROM gl JOIN st ON st.player_id = gl.Player_ID AND st.season = CAST(SUBSTR(gl._season, 1, 4) AS INT) + 1
        WHERE ABS(gl.gl_min - st.st_min) / GREATEST(ABS(st.st_min), 1.0) > ?
          AND ABS(gl.gl_min - st.st_min) > 0.75 * st.st_gp
        """, [MIN_REL_TOL]).fetchall()
    return [f"player {r[0]} {r[1]}: gamelog min {round(r[2], 1)} vs season total {round(r[3], 1)}" for r in rows]


def check_team_pts_min_consistency(con) -> list[str]:
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_hist_team_seasons" not in present or "silver_hist_gamelogs" not in present:
        return []
    if not _has_cols(con, "silver_hist_gamelogs", {"team_id", "_season", "season_type", "pts", "min"}):
        return []
    if not _has_cols(con, "silver_hist_team_seasons", {"team_id", "_season", "season_type", "measure_type", "per_mode", "pts", "min"}):
        return []
    problems = []
    rows = con.execute(
        """
        WITH gl AS (
            SELECT team_id, _season, season_type, SUM(pts) AS gl_pts, SUM(min) / 5.0 AS gl_min
            FROM silver_hist_gamelogs
            GROUP BY 1, 2, 3
        ),
        st AS (
            SELECT team_id, _season, season_type, SUM(pts) AS st_pts, SUM(min) AS st_min
            FROM silver_hist_team_seasons
            WHERE measure_type = 'base' AND per_mode = 'totals'
            GROUP BY 1, 2, 3
        )
        SELECT gl.team_id, gl._season, gl.season_type, gl.gl_pts, st.st_pts, gl.gl_min, st.st_min
        FROM gl JOIN st ON st.team_id = gl.team_id AND st._season = gl._season AND st.season_type = gl.season_type
        """).fetchall()
    for tid, season, stype, gl_pts, st_pts, gl_min, st_min in rows:
        if st_pts is not None and abs((gl_pts or 0) - st_pts) > TEAM_PTS_ABS_TOL:
            problems.append(f"team {tid} {season} {stype}: gamelog pts {gl_pts} vs season total {st_pts}")
        if st_min and abs((gl_min or 0) - st_min) / max(abs(st_min), 1.0) > MIN_REL_TOL:
            problems.append(f"team {tid} {season} {stype}: gamelog min {round(gl_min or 0, 1)} vs season total {round(st_min, 1)}")
    return problems


def check_team_poss_consistency(con) -> list[str]:
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_hist_team_seasons" not in present or "silver_hist_gamelogs" not in present:
        return []
    if not _has_cols(con, "silver_hist_gamelogs", {"team_id", "_season", "season_type", "fga", "fta", "oreb", "tov"}):
        return []
    if not _has_cols(con, "silver_hist_team_seasons", {"team_id", "_season", "season_type", "measure_type", "per_mode", "poss"}):
        return []
    rows = con.execute(
        """
        WITH gl AS (
            SELECT team_id, _season, season_type,
                   SUM(fga + 0.44 * fta - oreb + tov) AS est_poss
            FROM silver_hist_gamelogs
            GROUP BY 1, 2, 3
        ),
        st AS (
            SELECT team_id, _season, season_type, SUM(poss) AS st_poss
            FROM silver_hist_team_seasons
            WHERE measure_type = 'advanced' AND per_mode = 'totals'
            GROUP BY 1, 2, 3
        )
        SELECT gl.team_id, gl._season, gl.season_type, gl.est_poss, st.st_poss
        FROM gl JOIN st ON st.team_id = gl.team_id AND st._season = gl._season AND st.season_type = gl.season_type
        WHERE st.st_poss IS NOT NULL AND st.st_poss > 0
          AND ABS(gl.est_poss - st.st_poss) / st.st_poss > ?
        """, [POSS_REL_TOL]).fetchall()
    return [f"team {r[0]} {r[1]} {r[2]}: gamelog-estimated poss {round(r[3], 0)} vs season total {round(r[4], 0)}" for r in rows]


def check_totals_consistency(warehouse: Path) -> list[str]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        problems: list[str] = []
        problems += check_player_pts_consistency(con)
        problems += check_player_min_consistency(con)
        problems += check_team_pts_min_consistency(con)
        problems += check_team_poss_consistency(con)
        return problems
    finally:
        con.close()
