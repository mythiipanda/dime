def roster_population_invariants(con, cols_of, present) -> list[str]:
    problems: list[str] = []
    if not ({"team", "player"} <= cols_of("silver_cap_players")
            and "silver_cap_players" in present):
        return problems
    lagging = con.execute(
        "WITH cp AS ("
        "  SELECT upper(trim(CAST(team AS VARCHAR))) t, "
        "  COUNT(DISTINCT player) c FROM silver_cap_players GROUP BY 1"
        "), ss AS ("
        "  SELECT upper(trim(CAST(TEAM AS VARCHAR))) t, "
        "  COUNT(DISTINCT PLAYER_NAME) c FROM silver_salaries GROUP BY 1"
        ") "
        "SELECT cp.t, cp.c, ss.c FROM cp JOIN ss ON cp.t = ss.t "
        "WHERE ss.c + 3 < cp.c ORDER BY cp.c - ss.c DESC LIMIT 5").fetchall()
    covered_teams = con.execute(
        "SELECT COUNT(*) FROM ("
        "  SELECT upper(trim(CAST(team AS VARCHAR))) t FROM silver_cap_players GROUP BY 1"
        ") cp JOIN ("
        "  SELECT upper(trim(CAST(TEAM AS VARCHAR))) t FROM silver_salaries GROUP BY 1"
        ") ss ON cp.t = ss.t").fetchone()[0]
    if covered_teams >= 25:
        for team, cap_count, sal_count in lagging:
            problems.append(
                f"silver_salaries: {team} carries {sal_count} distinct "
                f"players against {cap_count} in silver_cap_players — "
                "roster population coverage hole; team-total payroll "
                "claims on this subset are unsupported")
    return problems
