import duckdb

CROSS_SOURCE_ABS_TOL = 1000.0


def check_cap_hit_present(con):
    rows = con.execute(
        """
        select count(*),
          sum(case when CAP_HIT is null then 1 else 0 end),
          sum(case when CAP_HIT < 0 then 1 else 0 end)
        from silver_contracts
        """
    ).fetchone()
    total, nulls, negatives = rows
    return (nulls or 0) + (negatives or 0), total or 0


def check_salary_cap_hit_internal(con):
    rows = con.execute(
        """
        select PLAYER_NAME, TEAM, SEASON_YEAR, SALARY, CAP_HIT
        from silver_contracts
        where abs(SALARY - CAP_HIT) > 1
        """
    ).fetchall()
    total = con.execute("select count(*) from silver_contracts").fetchone()[0]
    return rows, total


def check_cross_source_player_salary(con):
    rows = con.execute(
        """
        with cp as (
          select player, team, salary from silver_cap_players
        ),
        ch as (
          select PLAYER_NAME, TEAM, CAP_HIT from silver_contracts
          where coalesce(TERMINATED, false) = false
            and _season = (select max(_season) from silver_contracts)
        )
        select cp.player, cp.team, cp.salary, ch.CAP_HIT
        from cp join ch on cp.player = ch.PLAYER_NAME and cp.team = ch.TEAM
        where abs(cp.salary - ch.CAP_HIT) > ?
        """,
        [CROSS_SOURCE_ABS_TOL],
    ).fetchall()
    total = con.execute(
        """
        select count(*) from silver_cap_players cp
        join silver_contracts ch on cp.player = ch.PLAYER_NAME and cp.team = ch.TEAM
        where coalesce(ch.TERMINATED, false) = false
          and ch._season = (select max(_season) from silver_contracts)
        """
    ).fetchone()[0]
    return rows, total


def check_cap_hit_invariants(warehouse):
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        findings = {}
        bad, n = check_cap_hit_present(con)
        findings["cap_hit_present"] = {"violations": bad, "checked": n}
        rows, total = check_salary_cap_hit_internal(con)
        findings["salary_cap_hit_internal"] = {
            "violations": len(rows), "checked": total,
            "examples": [(p, t, s, round(sa), round(c)) for p, t, s, sa, c in rows[:5]],
        }
        rows, total = check_cross_source_player_salary(con)
        findings["cross_source_player_salary"] = {
            "violations": len(rows), "checked": total,
            "examples": [(p, t, round(sa), round(c)) for p, t, sa, c in rows[:5]],
        }
        return findings
    finally:
        con.close()
