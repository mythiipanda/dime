import duckdb

TS_ABS_TOL = 0.002
EFG_ABS_TOL = 0.002
PPG_ABS_TOL = 0.06
USG_ABS_TOL_PP = 1.5
MIN_GP = 10
MIN_FGA = 30
MIN_MINUTES = 100


def check_ts_pct(con):
    rows = con.execute(
        """
        with gl as (
          select Player_ID pid, _season season,
            sum(PTS) pts, sum(FGA) fga, sum(FTA) fta
          from silver_player_gamelogs group by 1, 2
          having sum(FGA) > ? and sum(MIN) > ?
        )
        select g.pid, g.season,
          g.pts / nullif(2 * (g.fga + 0.44 * g.fta), 0) as recomputed, a.TS_PCT
        from gl g join silver_advanced a on a.PLAYER_ID = g.pid and a._season = g.season
        """,
        [MIN_FGA, MIN_MINUTES],
    ).fetchall()
    bad = [(pid, season, round(rec, 4), round(stored, 4)) for pid, season, rec, stored in rows
           if rec is not None and stored is not None and abs(rec - stored) > TS_ABS_TOL]
    return bad, len(rows)


def check_efg_pct(con):
    rows = con.execute(
        """
        with gl as (
          select Player_ID pid, _season season, sum(FGM) fgm, sum(FG3M) fg3m, sum(FGA) fga
          from silver_player_gamelogs group by 1, 2
          having sum(FGA) > ? and sum(MIN) > ?
        )
        select g.pid, g.season,
          (g.fgm + 0.5 * g.fg3m) / nullif(g.fga, 0) as recomputed, a.EFG_PCT
        from gl g join silver_advanced a on a.PLAYER_ID = g.pid and a._season = g.season
        """,
        [MIN_FGA, MIN_MINUTES],
    ).fetchall()
    bad = [(pid, season, round(rec, 4), round(stored, 4)) for pid, season, rec, stored in rows
           if rec is not None and stored is not None and abs(rec - stored) > EFG_ABS_TOL]
    return bad, len(rows)


def check_per_game_rates(con):
    rows = con.execute(
        """
        with gl as (
          select Player_ID pid, _season season,
            sum(PTS) * 1.0 / count(*) as ppg, count(*) as gp
          from silver_player_gamelogs group by 1, 2
          having count(*) >= ?
        )
        select g.pid, g.season, g.ppg, s.PPG
        from gl g join silver_player_season s on s.PLAYER_ID = g.pid and s._season = g.season
        """,
        [MIN_GP],
    ).fetchall()
    bad = [(pid, season, round(rec, 3), round(stored, 3)) for pid, season, rec, stored in rows
           if rec is not None and stored is not None and abs(rec - stored) > PPG_ABS_TOL]
    return bad, len(rows)


def check_usage_pct(con):
    rows = con.execute(
        """
        with gl as (
          select Player_ID pid, _season season,
            sum(FGA) fga, sum(FTA) fta, sum(TOV) tov, sum(MIN) mins
          from silver_player_gamelogs group by 1, 2
        ),
        tm as (
          select _season season, sum(FGA) tfga, sum(FTA) tfta, sum(TOV) ttov, sum(MIN) tmins
          from silver_player_gamelogs group by 1
        )
        select g.pid, g.season,
          100.0 * (g.fga + 0.44 * g.fta + g.tov) * (tm.tmins / 5.0)
            / nullif(g.mins * (tm.tfga + 0.44 * tm.tfta + tm.ttov), 0) as recomputed,
          a.USG_PCT * 100 as stored
        from gl g
        join tm on tm.season = g.season
        join silver_advanced a on a.PLAYER_ID = g.pid and a._season = g.season
        where g.mins > ?
        """,
        [MIN_MINUTES],
    ).fetchall()
    bad = [(pid, season, round(rec, 2), round(stored, 2)) for pid, season, rec, stored in rows
           if rec is not None and stored is not None and abs(rec - stored) > USG_ABS_TOL_PP]
    return bad, len(rows)


def check_minutes_resolution(con):
    rows = con.execute(
        "select count(*), sum(case when MIN != floor(MIN) then 1 else 0 end) from silver_player_gamelogs"
    ).fetchone()
    total, fractional = rows
    return (total or 0), (fractional or 0)


def check_derived_invariants(warehouse):
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        findings = {}
        for name, fn in (("ts_pct", check_ts_pct), ("efg_pct", check_efg_pct),
                         ("per_game_rates", check_per_game_rates), ("usage_pct", check_usage_pct)):
            bad, n = fn(con)
            findings[name] = {"violations": len(bad), "checked": n, "examples": bad[:5]}
        total, fractional = check_minutes_resolution(con)
        findings["minutes_resolution"] = {"rows": total, "fractional_rows": fractional}
        return findings
    finally:
        con.close()
