from pathlib import Path

from warehouse_invariants import *
from warehouse_integrity_checks import *


def _cap_line_invariants(con, cols_of) -> list[str]:
    problems: list[str] = []
    cap_cols = cols_of("silver_cap_history")
    if {"salary_cap", "luxury_tax", "apron_1", "apron_2"} <= cap_cols:
        disordered = con.execute(
            "SELECT COUNT(*) FROM silver_cap_history WHERE NOT ("
            "salary_cap < luxury_tax AND luxury_tax <= apron_1 AND apron_1 < apron_2)"
        ).fetchone()[0]
        if disordered:
            problems.append(
                f"silver_cap_history: {disordered} seasons violate "
                "cap < tax <= apron1 < apron2 ordering")
        try:
            from shared.sources.cba_article_vii import CBA_ARTICLE_VII
            if "season_label" in cap_cols:
                for season, expected in CBA_ARTICLE_VII.items():
                    row = con.execute(
                        "SELECT salary_cap, luxury_tax, apron_1, apron_2 "
                        "FROM silver_cap_history WHERE season_label = ?",
                        [season]).fetchone()
                    if row is None:
                        continue
                    actual = tuple(None if v is None else int(round(v)) for v in row)
                    want = (expected["cap"], expected["tax"],
                            expected["apron1"], expected["apron2"])
                    if actual != want:
                        problems.append(
                            f"silver_cap_history: {season} lines {actual} disagree "
                            f"with the CBA Article VII release amounts {want} — "
                            "constants mutation or stale warehouse rows")
        except Exception as exc:
            problems.append(
                f"silver_cap_history: Article VII cross-check could not run: {exc}")

    room_cap_cols = cols_of("silver_cap_room")
    if {"CAP_SEASON", "PROJECTED_CAP", "PROJECTED_TAX",
            "PROJECTED_APRON1", "PROJECTED_APRON2"} <= room_cap_cols:
        disordered_room = con.execute(
            "SELECT COUNT(*) FROM silver_cap_room WHERE NOT ("
            "PROJECTED_CAP < PROJECTED_TAX AND PROJECTED_TAX <= PROJECTED_APRON1 "
            "AND PROJECTED_APRON1 < PROJECTED_APRON2)"
        ).fetchone()[0]
        if disordered_room:
            problems.append(
                f"silver_cap_room: {disordered_room} rows violate "
                "projected cap < tax <= apron1 < apron2 ordering")
    return problems


def check_invariants(warehouse: Path,
                     declared: list[str] | None = None) -> list[str]:
    import duckdb
    if declared is None:
        declared = declared_tables()
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems: list[str] = []
        for table in declared:
            if table not in present:
                problems.append(
                    f"{table}: declared table missing from warehouse")
            elif con.execute(
                    f'SELECT COUNT(*) FROM "{table}"').fetchone()[0] == 0:
                problems.append(
                    f"{table}: declared table present but empty")
        table_cols = {
            t: {r[0] for r in con.execute(f'DESCRIBE "{t}"').fetchall()}
            for t in present
        }

        from shared.player_key_joins import check_join_coverage
        problems.extend(check_join_coverage(con))

        def cols_of(table: str) -> set[str]:
            return table_cols.get(table, set())

        for table, team_col in (("silver_player_season", "TEAM"),
                                ("silver_hist_player_seasons", "team_abbreviation")):
            if table not in present or team_col not in cols_of(table):
                continue
            tot = con.execute(
                f"SELECT COUNT(*) FROM \"{table}\" WHERE CAST(\"{team_col}\" AS VARCHAR) = 'TOT'"
            ).fetchone()[0]
            if tot:
                problems.append(
                    f"{table}: {tot} TOT rows — aggregate rows must be attributed "
                    "to the final team, not passed through as TOT, or "
                    "team-filtered queries double-count traded players")

        for table in sorted(present):
            if not (table.startswith("silver_") or table.startswith("gold_")):
                continue
            for provenance_col in ("_season", "_source"):
                if provenance_col not in cols_of(table):
                    continue
                nulls = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" WHERE "{provenance_col}" IS NULL'
                ).fetchone()[0]
                if nulls:
                    problems.append(
                        f"{table}: {nulls} rows with NULL {provenance_col} — "
                        "provenance columns are written non-null by save_frame, "
                        "so nulls mean an off-path write")
            if "PLAYER_KEY" in cols_of(table):
                id_col = next(
                    (c for c in ("PLAYER_ID", "Player_ID", "person_id",
                                 "PERSON_ID", "player_id") if c in cols_of(table)),
                    None)
                if id_col:
                    unkeyed = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" '
                        f'WHERE "PLAYER_KEY" IS NULL AND "{id_col}" IS NOT NULL'
                    ).fetchone()[0]
                    if unkeyed:
                        problems.append(
                            f"{table}: {unkeyed} rows with NULL PLAYER_KEY but "
                            f"non-null {id_col} — write-boundary materialization "
                            "gap (baseline rows never backfilled); run the "
                            "player-key backfill migration before publish")

        for table, game_col in sorted(DENSITY_TABLES.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            rows = con.execute(
                f'SELECT _season, COUNT(*) * 1.0 / COUNT(DISTINCT "{game_col}"), '
                f'COUNT(DISTINCT "{game_col}") FROM "{table}" GROUP BY _season'
            ).fetchall()
            ref = max((r[1] for r in rows if r[2] >= 200), default=0.0)
            if not ref:
                continue
            for season, density, games in rows:
                if games >= DENSITY_MIN_GAMES and density < DENSITY_MIN_RATIO * ref:
                    problems.append(
                        f"{table}: season {season} density {density:.1f} rows/game "
                        f"is a thin slice of the {ref:.1f} reference — partial seeding")

        for table, cols in sorted(REQUIRED_COLUMNS.items()):
            if table not in present:
                continue
            have = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            missing = [c for c in cols if c not in have]
            if missing:
                problems.append(
                    f"{table}: required columns missing: {', '.join(missing)}")

                continue
            floor = REQUIRED_COLUMNS_SEASON_FLOOR.get(table)
            scoped = floor is not None and "_season" in have
            for c in cols:
                if scoped:
                    n = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NULL'
                        " AND _season >= ?",
                        [floor],
                    ).fetchone()[0]
                else:
                    n = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NULL'
                    ).fetchone()[0]
                if n:
                    scope = f" in seasons >= {floor}" if scoped else ""
                    problems.append(f"{table}: {n} rows with NULL {c}{scope}")

        for table, (team_col, bound) in sorted(GP_BOUNDS.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            rows = con.execute(
                f'SELECT _season, "{team_col}", COUNT(*) c FROM "{table}" '
                f"GROUP BY _season, \"{team_col}\" HAVING c > {bound} "
                f"ORDER BY c DESC LIMIT 5"
            ).fetchall()
            for season, team, c in rows:
                problems.append(
                    f"{table}: {team} has {c} rows in {season} — over the "
                    f"{bound}-game bound, count inflation")

        for table in sorted(SEASON_FORMAT_TABLES):
            if table not in present or "_season" not in cols_of(table):
                continue
            bad = con.execute(
                f'SELECT COUNT(DISTINCT _season) FROM "{table}" '
                "WHERE _season !~ '^[0-9]{4}-[0-9]{2}$'").fetchone()[0]
            if bad:
                problems.append(
                    f"{table}: {bad} season labels outside the YYYY-YY format")

        breadth = 0
        for probe in ("silver_hist_gamelogs", "silver_hist_player_seasons"):
            if probe in present and "_season" in cols_of(probe):
                n = con.execute(
                    f'SELECT COUNT(DISTINCT _season) FROM "{probe}"').fetchone()[0]
                breadth = max(breadth, n)
        broad = breadth >= 5

        for table in sorted(SEASON_SPAN_EXPECTATIONS):
            if table not in present or "_season" not in cols_of(table):
                continue
            seasons = sorted({
                r[0] for r in con.execute(
                    f'SELECT DISTINCT _season FROM "{table}"').fetchall()
                if r[0] and len(str(r[0])) == 7 and str(r[0])[4] == '-'
            })
            if not seasons:
                continue
            expected_start, expected_end = SEASON_SPAN_EXPECTATIONS[table]
            for earlier, later in zip(seasons, seasons[1:]):
                if int(later[:4]) - int(earlier[:4]) > 1:
                    missing = []
                    year = int(earlier[:4]) + 1
                    while year < int(later[:4]):
                        missing.append(f"{year}-{str(year + 1)[2:]}")
                        year += 1
                    problems.append(
                        f"{table}: season gap {earlier} -> {later}, "
                        f"missing {', '.join(missing)} inside the span")
            if not broad:
                continue
            if seasons[0] > expected_start:
                problems.append(
                    f"{table}: span starts at {seasons[0]}, expected coverage "
                    f"back to {expected_start} — historical seasons dropped")
            if seasons[-1] < expected_end:
                problems.append(
                    f"{table}: span ends at {seasons[-1]}, expected coverage "
                    f"through {expected_end} — recent seasons missing or dropped")

        for table, (pattern, kind) in sorted(SEASON_FORMAT_EXEMPTIONS.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            bad = con.execute(
                f'SELECT COUNT(DISTINCT _season) FROM "{table}" '
                f"WHERE _season !~ '{pattern}'").fetchone()[0]
            if bad:
                problems.append(
                    f"{table}: {bad} _season labels outside the documented "
                    f"{kind} format {pattern}")

        bs_cols = cols_of("silver_boxscores")
        tg_cols = cols_of("silver_team_games")
        if {"GAME_ID", "TEAM_ID", "points"} <= bs_cols and {"Game_ID", "Team_ID", "PTS"} <= tg_cols:
            mismatches = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT bs.GAME_ID, bs.TEAM_ID, SUM(bs.points) ppts, MAX(tg.PTS) tpts "
                'FROM silver_boxscores bs JOIN silver_team_games tg '
                'ON tg."Game_ID" = bs.GAME_ID AND tg."Team_ID" = bs.TEAM_ID '
                "GROUP BY bs.GAME_ID, bs.TEAM_ID) z WHERE ppts != tpts").fetchone()[0]
            if mismatches:
                problems.append(
                    f"silver_boxscores: {mismatches} team-games where summed player "
                    "points diverge from silver_team_games PTS — scoring answers corrupt")

        hist_lu_cols = cols_of("silver_hist_lineups")
        if {"season", "season_type", "measure_type", "per_mode", "group_id", "team_id"} <= hist_lu_cols:
            dupes = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT season, season_type, measure_type, per_mode, group_id, team_id, COUNT(*) c "
                "FROM silver_hist_lineups GROUP BY 1, 2, 3, 4, 5, 6 HAVING c > 1) q").fetchone()[0]
            if dupes:
                problems.append(
                    f"silver_hist_lineups: {dupes} lineup keys with multiple rows in the "
                    "same season/season_type/measure/per_mode — minutes and ratings "
                    "multiply under any aggregation")

        lineup_cols = cols_of("silver_lineups")
        if {"TEAM_ID", "GP", "W", "L", "MIN"} <= lineup_cols and "_season" in lineup_cols:
            wl = con.execute(
                'SELECT COUNT(*) FROM silver_lineups WHERE "W" + "L" != "GP"').fetchone()[0]
            if wl:
                problems.append(
                    f"silver_lineups: {wl} rows where W+L != GP — lineup "
                    "win-loss bookkeeping corrupt")
            neg = con.execute(
                'SELECT COUNT(*) FROM silver_lineups WHERE "MIN" < 0 OR "GP" < 0').fetchone()[0]
            if neg:
                problems.append(
                    f"silver_lineups: {neg} rows with negative minutes or games")
            tg_cols2 = cols_of("silver_team_games")
            if {"Team_ID", "MIN"} <= tg_cols2 and "_season" in tg_cols2:
                over = con.execute(
                    "SELECT COUNT(*) FROM ("
                    'SELECT z.team, z.season FROM ('
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2) z "
                    'JOIN (SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2) t "
                    "ON t.team = z.team AND t.season = z.season "
                    "WHERE z.m > t.tmin * 1.001) q").fetchone()[0]
                if over:
                    problems.append(
                        f"silver_lineups: {over} team-seasons where summed lineup "
                        "minutes exceed silver_team_games minutes — double-counted lineups")
                ghost = con.execute(
                    "SELECT COUNT(*) FROM ("
                    'SELECT z.team, z.season, z.m / t.tmin ratio FROM ('
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2) z "
                    'JOIN (SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2) t "
                    "ON t.team = z.team AND t.season = z.season "
                    "WHERE t.tmin > 1000 AND z.m < t.tmin * 0.02) q").fetchone()[0]
                if ghost:
                    problems.append(
                        f"silver_lineups: {ghost} team-seasons where summed lineup "
                        "minutes cover under 2% of team minutes — lineups missing or lost")
                recon = con.execute(
                    "WITH z AS ("
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2), "
                    "t AS ("
                    'SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2), "
                    "r AS ("
                    "SELECT z.season, z.team, z.m / t.tmin ratio "
                    "FROM z JOIN t ON t.team = z.team AND t.season = z.season "
                    "WHERE t.tmin > 1000) "
                    "SELECT season, AVG(ratio), MIN(ratio), MAX(ratio), COUNT(*) "
                    "FROM r GROUP BY 1 ORDER BY 1").fetchall()
                if recon:
                    max_season = max(r[0] for r in recon)
                    bad = [r for r in recon
                           if r[0] != max_season
                           and r[4] >= 20
                           and not 0.19 <= r[1] <= 0.21]
                    for season, avg_r, min_r, max_r, nt in bad:
                        problems.append(
                            f"silver_lineups: season {season} lineup minutes reconcile "
                            f"to team minutes at {avg_r:.3f} avg (min {min_r:.3f}, "
                            f"max {max_r:.3f}) across {nt} teams — expected 0.200 "
                            "(lineup time vs player minutes); wrong minute units "
                            "or row inflation in the seeding path")
                dup = 0
                if "GROUP_ID" in cols_of("silver_lineups"):
                    dup = con.execute(
                        'SELECT COUNT(*) FROM ('
                        'SELECT "TEAM_ID", "GROUP_ID", _season, COUNT(*) c '
                        "FROM silver_lineups GROUP BY 1, 2, 3 HAVING c > 1) q"
                    ).fetchone()[0]
                if dup:
                    worst = con.execute(
                        'SELECT "TEAM_ID", "GROUP_ID", _season, COUNT(*) c '
                        "FROM silver_lineups GROUP BY 1, 2, 3 HAVING c > 1 "
                        "ORDER BY c DESC LIMIT 3"
                    ).fetchall()
                    detail = "; ".join(
                        f"team {t} group {g} {s} x{c}" for t, g, s, c in worst)
                    problems.append(
                        f"silver_lineups: {dup} duplicated lineup keys "
                        "(TEAM_ID, GROUP_ID, _season) — measure-type "
                        f"duplication or count inflation; worst: {detail}")

        stints_cols = cols_of("silver_stints")
        if {"game_id", "home_team_id", "away_team_id", "poss_home", "poss_away"} <= stints_cols:
            out_of_range = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT game_id, home_team_id tid, SUM(poss_home) p "
                "FROM silver_stints GROUP BY game_id, home_team_id "
                "UNION ALL "
                "SELECT game_id, away_team_id, SUM(poss_away) "
                "FROM silver_stints GROUP BY game_id, away_team_id"
                f") z WHERE p < {POSS_SUM_MIN} OR p > {POSS_SUM_MAX}").fetchone()[0]
            if out_of_range:
                problems.append(
                    f"silver_stints: {out_of_range} team-games with possession sums "
                    f"outside [{POSS_SUM_MIN:.0f}, {POSS_SUM_MAX:.0f}] — count inflation or loss")
        if "duration_sec" in stints_cols:
            negative = con.execute(
                "SELECT COUNT(*) FROM silver_stints WHERE duration_sec < 0").fetchone()[0]
            if negative:
                problems.append(
                    f"silver_stints: {negative} rows with negative duration_sec")

        problems.extend(_cap_line_invariants(con, cols_of))

        contract_cols = cols_of("silver_contracts")
        if "SALARY" in contract_cols:
            negative = con.execute(
                "SELECT COUNT(*) FROM silver_contracts WHERE SALARY < 0").fetchone()[0]
            if negative:
                problems.append(
                    f"silver_contracts: {negative} rows with negative SALARY")

        if {"PLAYER_ID", "TEAM", "SALARY"} <= contract_cols and "_season" in contract_cols:
            dup_rows = con.execute(
                "SELECT COALESCE(CAST(PLAYER_ID AS VARCHAR), PLAYER_NAME) pid, "
                "TEAM, _season, SALARY, COUNT(*) c, "
                "STRING_AGG(DISTINCT PLAYER_NAME) AS name_list "
                "FROM silver_contracts GROUP BY 1, 2, 3, 4 HAVING c > 1 "
                "ORDER BY c DESC LIMIT 5").fetchall()
            for pid, team, season, salary, c, name_list in dup_rows:
                problems.append(
                    f"silver_contracts: player_id {pid} ({name_list}) on {team} in "
                    f"{season} carries {c} identical contract rows at "
                    f"${salary:,} — duplicated seeding, payroll double-counts")
            dead = con.execute(
                "SELECT PLAYER_ID, _season, STRING_AGG(DISTINCT TEAM) AS team_list, "
                "COUNT(DISTINCT TEAM) t FROM silver_contracts "
                "WHERE COALESCE(TERMINATED, FALSE) "
                "GROUP BY 1, 2 HAVING t > 1 LIMIT 5").fetchall()
            for pid, season, team_list, t in dead:
                problems.append(
                    f"silver_contracts: terminated player_id {pid} in {season} "
                    f"carries dead money on {t} teams ({team_list}) — dead money "
                    "must attribute to exactly one team")

        room_cols2 = cols_of("silver_cap_room")
        exception_cols = {"TEAM", "CAP_SEASON", "NTMLE_EST", "BAE_EST",
                          "ROOM_EST", "TMLE_EST", "PROJECTED_CAP"}
        if exception_cols <= room_cols2:
            for col, label in (("NTMLE_EST", "non-taxpayer MLE"),
                               ("BAE_EST", "bi-annual"),
                               ("ROOM_EST", "room exception"),
                               ("TMLE_EST", "taxpayer MLE")):
                bad = con.execute(
                    f'SELECT TEAM, CAP_SEASON, "{col}" FROM silver_cap_room '
                    f'WHERE "{col}" IS NULL OR "{col}" <= 0 LIMIT 5').fetchall()
                for team, cap_season, value in bad:
                    problems.append(
                        f"silver_cap_room: {team} {cap_season} {label} estimate "
                        f"{value} — exception figures must be positive")
                nonuniform = con.execute(
                    f'SELECT CAP_SEASON, COUNT(DISTINCT "{col}") v '
                    f"FROM silver_cap_room GROUP BY 1 HAVING v > 1").fetchall()
                for cap_season, v in nonuniform:
                    problems.append(
                        f"silver_cap_room: {cap_season} {label} carries {v} "
                        "distinct values across teams — one league-wide "
                        "exception amount per season")
            inconsistent_caps = con.execute(
                "SELECT CAP_SEASON, COUNT(DISTINCT PROJECTED_CAP) v "
                "FROM silver_cap_room GROUP BY 1 HAVING v > 1").fetchall()
            for cap_season, v in inconsistent_caps:
                problems.append(
                    f"silver_cap_room: {cap_season} PROJECTED_CAP carries {v} "
                    "distinct values across teams — one cap line per season")

        cp_cols = cols_of("silver_cap_players")
        if {"team", "player", "salary"} <= cp_cols and {"PLAYER_NAME", "TEAM", "SALARY"} <= contract_cols:
            offenders = con.execute(
                "WITH best AS ("
                "  SELECT cp.player, cp.team, cp.salary, cp._season, "
                "  MIN(ABS(cp.salary - ct.SALARY)) best_abs, "
                "  MIN(ABS(cp.salary - ct.SALARY) * 1.0 / ct.SALARY) best_rel, "
                "  MAX(ct.SALARY) ref_salary "
                "  FROM silver_cap_players cp "
                "  JOIN silver_contracts ct ON ct.PLAYER_NAME = cp.player "
                "  AND ct._season = cp._season "
                "  WHERE ct.SALARY > 0 AND NOT COALESCE(ct.TERMINATED, FALSE) "
                "  AND NOT COALESCE(ct.TWO_WAY, FALSE) "
                "  GROUP BY cp.player, cp.team, cp.salary, cp._season"
                ") "
                "SELECT player, team, salary, ref_salary, _season FROM best "
                "WHERE best_rel > 0.05 AND best_abs > 3000000 "
                "ORDER BY best_abs DESC LIMIT 20").fetchall()
            xs_exemptions = set()
            if {"player", "team", "season", "kind", "applied_status"} <= cols_of("silver_contract_overrides"):
                xs_exemptions = {
                    (r[0], r[1], r[2]) for r in con.execute(
                        "SELECT player, team, season FROM silver_contract_overrides "
                        "WHERE kind = 'exemption' AND applied_status = 'documented'"
                    ).fetchall()
            }
            minor = con.execute(
                "WITH best AS ("
                "  SELECT cp.player, cp.team, cp.salary, cp._season, "
                "  MIN(ABS(cp.salary - ct.SALARY)) best_abs, "
                "  MIN(ABS(cp.salary - ct.SALARY) * 1.0 / ct.SALARY) best_rel, "
                "  MAX(ct.SALARY) ref_salary "
                "  FROM silver_cap_players cp "
                "  JOIN silver_contracts ct ON ct.PLAYER_NAME = cp.player "
                "  AND ct._season = cp._season "
                "  WHERE ct.SALARY > 0 AND NOT COALESCE(ct.TERMINATED, FALSE) "
                "  AND NOT COALESCE(ct.TWO_WAY, FALSE) "
                "  GROUP BY cp.player, cp.team, cp.salary, cp._season"
                ") "
                "SELECT player, team, salary, ref_salary, _season FROM best "
                "WHERE best_rel > 0.05 AND NOT (best_rel > 0.05 AND best_abs > 3000000) "
                "ORDER BY best_abs DESC LIMIT 20").fetchall()
            minor = [m for m in minor
                     if (m[0], m[1], m[4]) not in xs_exemptions]
            for player, team, cap_salary, contract_salary, _season in minor[:5]:
                problems.append(
                    f"silver_cap_players: {player} ({team}) cap salary "
                    f"${cap_salary:,} vs silver_contracts ${contract_salary:,} "
                    "— minor cross-source payroll divergence (below "
                    "systemic scale; contract complexity or small source "
                    "disagreement)")
            offenders = [o for o in offenders
                         if (o[0], o[1], o[4]) not in xs_exemptions][:5]
            for player, team, cap_salary, contract_salary, _season in offenders:
                problems.append(
                    f"silver_cap_players: {player} ({team}) cap salary "
                    f"${cap_salary:,} disagrees with silver_contracts "
                    f"${contract_salary:,} beyond 5% — cross-source payroll "
                    "misalignment")

        if {"team", "player"} <= cp_cols and "silver_cap_players" in present:
            thin_teams = con.execute(
                "SELECT team, COUNT(*) c FROM silver_cap_players "
                "GROUP BY 1 HAVING c < 5 ORDER BY c LIMIT 5").fetchall()
            total_teams = con.execute(
                "SELECT COUNT(DISTINCT team) FROM silver_cap_players").fetchone()[0]
            if total_teams >= 25:
                for team, c in thin_teams:
                    problems.append(
                        f"silver_cap_players: {team} carries only {c} players — "
                        "seeder dropping rows (vendor upstream carries 6-13 per "
                        "team; below 5 is never upstream-legitimate)")
            nan_rows = con.execute(
                "SELECT COUNT(*) FROM silver_cap_players "
                "WHERE lower(trim(CAST(contract_type AS VARCHAR))) = 'nan' "
                "OR lower(trim(CAST(player AS VARCHAR))) IN ('nan', 'none', '')"
                ).fetchone()[0] if "contract_type" in cp_cols else 0
            if nan_rows:
                problems.append(
                    f"silver_cap_players: {nan_rows} rows carry literal 'nan'/"
                    "empty contract_type or player strings — unnormalized "
                    "upstream nulls flowing through the seeder")
            dupes = con.execute(
                "SELECT team, player, COUNT(*) c FROM silver_cap_players "
                "GROUP BY 1, 2 HAVING c > 1 LIMIT 5").fetchall()
            for team, player, c in dupes:
                problems.append(
                    f"silver_cap_players: {player} ({team}) duplicated {c}x — "
                    "active-row uniqueness violated")

        sal_cols = cols_of("silver_salaries")
        if {"TEAM", "PLAYER_NAME"} <= sal_cols and "silver_salaries" in present:
            sal_dupes = con.execute(
                "SELECT TEAM, PLAYER_NAME, COUNT(*) c FROM silver_salaries "
                "GROUP BY 1, 2 HAVING c > 1 LIMIT 5").fetchall()
            for team, player, c in sal_dupes:
                problems.append(
                    f"silver_salaries: {player} ({team}) duplicated {c}x — "
                    "one row per player-team contract expected")
            sal_thin = con.execute(
                "SELECT TEAM, COUNT(*) c FROM silver_salaries "
                "GROUP BY 1 HAVING c < 10 ORDER BY c LIMIT 5").fetchall()
            total_sal_teams = con.execute(
                "SELECT COUNT(DISTINCT TEAM) FROM silver_salaries").fetchone()[0]
            if total_sal_teams >= 25:
                for team, c in sal_thin:
                    problems.append(
                        f"silver_salaries: {team} carries only {c} rows — "
                        "roster coverage hole (13-19 rows per team expected "
                        "including dead money)")
            if {"team", "player"} <= cols_of("silver_cap_players") and "silver_cap_players" in present:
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

        if {"SEASON_YEAR", "TEAM", "PLAYER_ID", "SALARY"} <= contract_cols and "CAP_HIT" not in contract_cols:
            problems.append(
                "silver_contracts: CAP_HIT column missing — the contracts_cap_hit "
                "seeder did not run; the payroll reconciliation gate cannot evaluate")
        ov_cols = cols_of("silver_contract_overrides")
        if {"player", "kind", "applied_status", "citation", "override_date"} <= ov_cols:
            stale = con.execute(
                "SELECT player, team, season, kind FROM silver_contract_overrides "
                "WHERE applied_status IN ('stale', 'absent') LIMIT 5").fetchall()
            for player, team, season, kind in stale:
                problems.append(
                    f"silver_contract_overrides: {player} ({team} {season}) "
                    f"{kind} is stale or the player is absent — upstream value "
                    "changed; review or retire the override")
            undocumented = con.execute(
                "SELECT player FROM silver_contract_overrides "
                "WHERE citation IS NULL OR citation = '' "
                "OR override_date IS NULL OR override_date = '' "
                "OR proof IS NULL OR proof = '' LIMIT 5").fetchall()
            for (player,) in undocumented:
                problems.append(
                    f"silver_contract_overrides: {player} lacks citation, proof "
                    "or date — overrides must be independently documented")
            exemptions = {
                (r[0], r[1], r[2]) for r in con.execute(
                    "SELECT player, team, season FROM silver_contract_overrides "
                    "WHERE kind = 'exemption' AND applied_status = 'documented'"
                ).fetchall()
            }
        else:
            exemptions = set()

        if {"CAP_HIT", "SEASON_YEAR", "TEAM", "PLAYER_ID"} <= contract_cols:
            current_year = con.execute(
                "SELECT MAX(SEASON_YEAR) FROM silver_contracts").fetchone()[0]
            if current_year is not None:
                payroll_rows = con.execute(
                    "SELECT TEAM, SUM(CAP_HIT) FROM silver_contracts "
                    "WHERE SEASON_YEAR = ? GROUP BY TEAM", [current_year]).fetchall()
                cap_row = con.execute(
                    "SELECT salary_cap FROM silver_cap_history WHERE season = ?",
                    [current_year]).fetchone() if "silver_cap_history" in present else None
                salary_cap = cap_row[0] if cap_row and cap_row[0] else 150_000_000.0
                lo = CONTRACT_PAYROLL_MIN_CAP_RATIO * salary_cap
                hi = CONTRACT_PAYROLL_MAX_CAP_RATIO * salary_cap
                for team, payroll in payroll_rows:
                    if payroll is None or payroll < lo or payroll > hi:
                        problems.append(
                            f"silver_contracts: {team} payroll "
                            f"{(payroll or 0) / 1e6:.1f}M outside the plausible band "
                            f"[{lo / 1e6:.0f}M, {hi / 1e6:.0f}M] for season year "
                            f"{current_year} — contract rows lost, duplicated or misvalued")
                room_cols = cols_of("silver_cap_room")
                if {"TEAM", "CAP_SEASON", "COMMITTED_SALARY"} <= room_cols:
                    cap_season = f"{current_year - 1}-{str(current_year)[2:]}"
                    room = {
                        r[0]: r[1] for r in con.execute(
                            "SELECT TEAM, COMMITTED_SALARY FROM silver_cap_room "
                            "WHERE CAP_SEASON = ?", [cap_season]).fetchall()
                        if r[1] is not None
                    }
                    for team, payroll in payroll_rows:
                        committed = room.get(team)
                        if committed and payroll is not None and committed > 0:
                            if abs(payroll - committed) / committed > CONTRACT_PAYROLL_ROOM_TOLERANCE:
                                problems.append(
                                    f"silver_contracts: {team} CAP_HIT payroll "
                                    f"{payroll / 1e6:.1f}M disagrees with cap_room "
                                    f"committed {committed / 1e6:.1f}M for {cap_season} — "
                                    "contract or summary table out of sync")

        if "Game_ID" in tg_cols:
            bad_ids = con.execute(
                'SELECT COUNT(DISTINCT "Game_ID") FROM silver_team_games '
                'WHERE length("Game_ID") != 10').fetchone()[0]
            if bad_ids:
                problems.append(
                    f"silver_team_games: {bad_ids} game ids outside the 10-character format")

        sal_cols = cols_of("silver_salaries")
        if {"ROW_KIND", "PLAYER_NAME", "TEAM"} <= sal_cols:
            multi_team = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT PLAYER_NAME FROM silver_salaries "
                "WHERE LOWER(REPLACE(COALESCE(ROW_KIND, 'roster'), '-', '_')) = 'roster' "
                "AND PLAYER_NAME IS NOT NULL "
                "GROUP BY PLAYER_NAME HAVING COUNT(DISTINCT TEAM) > 1) z").fetchone()[0]
            if multi_team:
                problems.append(
                    f"silver_salaries: {multi_team} players carry active roster "
                    "rows on multiple teams — one player must map to exactly "
                    "one team (dead-money components may span teams)")

        draft_cols = cols_of("silver_hist_draft")
        if {"DRAFT_YEAR", "OVERALL_PICK"} <= draft_cols:
            dup_picks = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT DRAFT_YEAR, OVERALL_PICK, COUNT(*) c FROM silver_hist_draft "
                "GROUP BY DRAFT_YEAR, OVERALL_PICK HAVING c > 1) z").fetchone()[0]
            if dup_picks:
                problems.append(
                    f"silver_hist_draft: {dup_picks} (year, overall pick) slots "
                    "carrying multiple players — draft duplication")
            gap_years = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT DRAFT_YEAR FROM ("
                "SELECT DRAFT_YEAR, OVERALL_PICK, "
                "MAX(OVERALL_PICK) OVER (PARTITION BY DRAFT_YEAR) mx, "
                "ROW_NUMBER() OVER (PARTITION BY DRAFT_YEAR ORDER BY OVERALL_PICK) rn "
                "FROM silver_hist_draft) z WHERE OVERALL_PICK != rn "
                "GROUP BY DRAFT_YEAR) g").fetchone()[0]
            if gap_years:
                problems.append(
                    f"silver_hist_draft: {gap_years} draft years with non-contiguous "
                    "overall pick numbering — picks missing")

        cp_cols = cols_of("silver_cap_players")
        if {"_season", "team", "player"} <= cp_cols:
            latest_season = con.execute(
                "SELECT MAX(_season) FROM silver_cap_players").fetchone()[0]
            if latest_season:
                multi = con.execute(
                    "SELECT COUNT(*) FROM ("
                    "SELECT player FROM silver_cap_players WHERE _season = ? "
                    "GROUP BY player HAVING COUNT(DISTINCT team) > 1) z",
                    [latest_season]).fetchone()[0]
                if multi:
                    problems.append(
                        f"silver_cap_players: {multi} players on multiple teams in "
                        f"{latest_season} — one roster player must map to one team")
                n_teams = con.execute(
                    "SELECT COUNT(DISTINCT team) FROM silver_cap_players "
                    "WHERE _season = ?", [latest_season]).fetchone()[0]
                if n_teams != 30:
                    problems.append(
                        f"silver_cap_players: {n_teams} teams present in {latest_season} "
                        "instead of 30 — roster rows lost or duplicated")

        if {"Game_ID", "Team_ID"} <= tg_cols and "_season" in tg_cols:
            rows = con.execute(
                'SELECT _season, "Team_ID", COUNT(DISTINCT "Game_ID") c '
                "FROM silver_team_games GROUP BY _season, \"Team_ID\"").fetchall()
            season_max = {}
            for season, _team, c in rows:
                season_max[season] = max(season_max.get(season, 0), c)
            thin = [(s, t, c) for s, t, c in rows
                    if season_max[s] >= TEAM_GAMES_COMPLETE_MIN
                    and c < season_max[s] - TEAM_GAMES_THIN_SLACK]
            for season, team, c in thin[:5]:
                problems.append(
                    f"silver_team_games: {team} has {c} games in {season} vs season "
                    f"max {season_max[season]} — team rows lost")

        ext_cols = cols_of("silver_boxscores_ext")
        if {"GAME_ID", "TEAM_ID", "PLAYER_ID"} <= ext_cols:
            off_ladder = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT GAME_ID, TEAM_ID, SUM(CAST(split_part(MINUTES, ':', 1) AS DOUBLE) "
                "+ CAST(split_part(MINUTES, ':', 2) AS DOUBLE) / 60.0) tm "
                "FROM silver_boxscores_ext WHERE MINUTES ~ '^[0-9]+:[0-9]+$' "
                "GROUP BY GAME_ID, TEAM_ID) z "
                "WHERE tm < 238.5 OR tm > 341.5 OR "
                "ABS((tm - 240) / 25.0 - ROUND((tm - 240) / 25.0)) * 25 > 1.5"
            ).fetchone()[0]
            if off_ladder:
                problems.append(
                    f"silver_boxscores_ext: {off_ladder} team-games off the minutes "
                    "ladder (240+25 per overtime) — row multiplication or loss")
            collisions = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
                "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1)"
            ).fetchone()[0]
            if collisions:
                worst = con.execute(
                    "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
                    "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1 "
                    "ORDER BY c DESC LIMIT 3"
                ).fetchall()
                detail = "; ".join(
                    f"game {g} team {t} player {p} x{c}" for g, t, p, c in worst)
                problems.append(
                    f"silver_boxscores_ext: {collisions} duplicated player-game "
                    "keys — row multiplication (verified: every duplicated "
                    f"key inflates team minutes off the 240+25/OT ladder); "
                    f"worst: {detail}")

        if {"GAME_ID", "TEAM_ID", "PLAYER_ID", "minutes", "_season"} <= bs_cols:
            rows = con.execute(
                "SELECT _season, GAME_ID, TEAM_ID, "
                "SUM(CAST(split_part(minutes, ':', 1) AS DOUBLE) "
                "+ CAST(split_part(minutes, ':', 2) AS DOUBLE) / 60.0) tm "
                "FROM silver_boxscores WHERE minutes ~ '^[0-9]+:[0-9]+$' "
                "GROUP BY _season, GAME_ID, TEAM_ID").fetchall()
            season_totals = {}
            season_bad = {}
            for season, _gid, _tid, tm in rows:
                ladder = round((tm - 240.0) / 25.0)
                if ladder < 0 or tm < 239.0:
                    off = abs(tm - 240.0)
                else:
                    off = abs(tm - (240.0 + 25.0 * ladder))
                season_totals[season] = season_totals.get(season, 0) + 1
                if ladder < 0 or off > MINUTES_CONSERVATION_TOLERANCE_MIN:
                    season_bad[season] = season_bad.get(season, 0) + 1
            for season, bad in sorted(season_bad.items()):
                total = season_totals[season]
                if total and bad / total > MINUTES_CONSERVATION_VIOLATION_RATE:
                    problems.append(
                        f"silver_boxscores: {bad}/{total} team-games in {season} have "
                        "player minutes off the 240+25/OT ladder — dropped or "
                        "duplicated player rows")

        shots_cols = cols_of("silver_shots")
        if ({"GAME_ID", "PLAYER_ID", "SHOT_ATTEMPTED_FLAG", "SHOT_MADE_FLAG",
             "SHOT_TYPE", "_season"} <= shots_cols
                and {"GAME_ID", "PLAYER_ID", "fieldGoalsAttempted", "fieldGoalsMade",
                     "threePointersAttempted", "_season"} <= bs_cols):
            rows = con.execute(
                "WITH sh AS ("
                "SELECT _season, GAME_ID, PLAYER_ID, "
                "SUM(SHOT_ATTEMPTED_FLAG) fga, SUM(SHOT_MADE_FLAG) fgm, "
                "SUM(CASE WHEN SHOT_TYPE LIKE '3PT%' THEN SHOT_ATTEMPTED_FLAG ELSE 0 END) tpa "
                "FROM silver_shots GROUP BY _season, GAME_ID, PLAYER_ID) "
                "SELECT sh._season, COUNT(*) n, "
                "SUM(CASE WHEN ABS(sh.fga - bs.fieldGoalsAttempted) > 1 "
                "OR sh.fgm != bs.fieldGoalsMade "
                "OR sh.tpa != bs.threePointersAttempted THEN 1 ELSE 0 END) bad "
                "FROM sh JOIN silver_boxscores bs "
                "ON bs._season = sh._season AND bs.GAME_ID = sh.GAME_ID "
                "AND bs.PLAYER_ID = sh.PLAYER_ID "
                "GROUP BY sh._season").fetchall()
            for season, n, bad in rows:
                if n and bad and bad / n > SHOTS_BOXSCORE_MISMATCH_RATE:
                    problems.append(
                        f"silver_shots: {bad}/{n} player-games in {season} disagree "
                        "with boxscore FGA/FGM/3PA beyond tolerance — dropped or "
                        "duplicated shot rows")

        if "PLAYER_ID" in bs_cols:
            bad_players = con.execute(
                "SELECT COUNT(*) FROM silver_boxscores "
                "WHERE PLAYER_ID IS NULL OR PLAYER_ID <= 0").fetchone()[0]
            if bad_players:
                problems.append(
                    f"silver_boxscores: {bad_players} rows with missing or "
                    "non-positive PLAYER_ID")

        if "silver_stints" in present:
            stint_cols = {r[0] for r in con.execute(
                'DESCRIBE "silver_stints"').fetchall()}
            if {"game_id", "duration_sec", "period_out"} <= stint_cols:
                rows = con.execute(
                    "SELECT game_id, SUM(duration_sec), MAX(period_out) "
                    "FROM silver_stints GROUP BY game_id").fetchall()
                medians = {}
                if "stint_number" in stint_cols:
                    dup_rows = con.execute(
                        "SELECT COUNT(*) FROM ("
                        "SELECT game_id, stint_number, COUNT(*) c "
                        "FROM silver_stints GROUP BY 1, 2 HAVING c > 1)"
                    ).fetchone()[0]
                    if dup_rows:
                        worst = con.execute(
                            "SELECT game_id, stint_number, COUNT(*) c "
                            "FROM silver_stints GROUP BY 1, 2 "
                            "ORDER BY c DESC LIMIT 1").fetchone()
                        problems.append(
                            f"silver_stints: {dup_rows} duplicated "
                            "(game_id, stint_number) keys — row multiplication; "
                            f"worst {worst[0]} stint {worst[1]} x{worst[2]}")
                ratios_by_season: dict[str, list[float]] = {}
                if "_season" in stint_cols:
                    season_of = {}
                    for row in con.execute(
                            "SELECT DISTINCT game_id, _season FROM silver_stints"
                            ).fetchall():
                        season_of[row[0]] = row[1]
                    for gid, total, maxp in rows:
                        if maxp is None or int(maxp) < 4:
                            continue
                        expect = 2880.0 + max(0, int(maxp) - 4) * 300.0
                        season = season_of.get(gid) or ""
                        ratios_by_season.setdefault(season, []).append(
                            float(total) / expect if expect else 0.0)
                for season, ratios in ratios_by_season.items():
                    if len(ratios) >= 100:
                        ordered = sorted(ratios)
                        medians[season] = ordered[len(ordered) // 2]
                thin_seasons = {s: m for s, m in medians.items() if m < 0.85}
                for season, median in sorted(thin_seasons.items()):
                    problems.append(
                        f"silver_stints: median game coverage in {season} is "
                        f"{median:.3f} of the clock — mass stint loss "
                        "(healthy seasons median ~0.89)")

        for cov_t, cov_g, ref_t, ref_g in COVERAGE_PAIRS:
            if cov_t not in present or ref_t not in present:
                continue
            if "_season" not in cols_of(cov_t) or "_season" not in cols_of(ref_t):
                continue
            ref_rows = dict(con.execute(
                f'SELECT _season, COUNT(DISTINCT "{ref_g}") FROM "{ref_t}" '
                "GROUP BY _season").fetchall())
            cov_rows = dict(con.execute(
                f'SELECT _season, COUNT(DISTINCT "{cov_g}") FROM "{cov_t}" '
                "GROUP BY _season").fetchall())
            for season, ref_games in sorted(ref_rows.items()):
                if ref_games < DENSITY_MIN_GAMES:
                    continue
                cov_games = cov_rows.get(season, 0)
                if cov_games < COVERAGE_MIN_RATIO * ref_games:
                    problems.append(
                        f"{cov_t}: season {season} covers {cov_games} distinct games "
                        f"vs {ref_games} in {ref_t} — partial coverage")

        for child, parent in sorted(SEASON_DERIVATION_PARITY.items()):
            if child not in present or parent not in present:
                continue
            if "_season" not in cols_of(child) or "_season" not in cols_of(parent):
                continue
            parent_max = con.execute(
                f'SELECT MAX(_season) FROM "{parent}"').fetchone()[0]
            child_max = con.execute(
                f'SELECT MAX(_season) FROM "{child}"').fetchone()[0]
            if parent_max and (not child_max or child_max < parent_max):
                problems.append(
                    f"{child}: latest season {child_max or 'none'} lags "
                    f"{parent} at {parent_max} — the source data carries it, "
                    "so the derivation silently dropped a season")

        player_dim_sources = [
            ("silver_player_dimension", ["player_id", "PLAYER_ID"]),
            ("silver_boxscores", ["PLAYER_ID"]),
            ("silver_hist_pbp", ["person_id"]),
            ("silver_player_season", ["player_id", "PLAYER_ID"]),
            ("silver_shots", ["PLAYER_ID"]),
        ]
        player_facts = [
            ("silver_player_gamelogs", ["Player_ID", "PLAYER_ID", "player_id"]),
            ("silver_playoff_gamelogs", ["Player_ID", "PLAYER_ID", "player_id"]),
            ("silver_zone_splits", ["PLAYER_ID", "player_id"]),
            ("silver_on_off_derived", ["player_id", "PLAYER_ID"]),
            ("silver_playoff_inactive", ["PLAYER_ID", "Player_ID", "player_id"]),
        ]
        team_dim_sources = [
            ("silver_boxscores", ["TEAM_ID"]),
            ("silver_hist_team_seasons", ["team_id", "TEAM_ID"]),
            ("silver_team_ratings", ["team_id", "TEAM_ID"]),
            ("silver_hist_shots", ["team_id", "TEAM_ID"]),
        ]
        team_facts = [
            ("silver_team_games", ["team_id", "TEAM_ID"]),
            ("silver_rosters", ["TEAM_ID", "team_id"]),
        ]

        def pick_col(table: str, candidates: list[str]) -> str | None:
            cols = cols_of(table)
            for c in candidates:
                if c in cols:
                    return c
            return None

        def build_dim(sources: list[tuple[str, list[str]]], alias: str) -> str | None:
            parts = []
            for table, candidates in sources:
                if table not in present:
                    continue
                col = pick_col(table, candidates)
                if col:
                    parts.append(f'SELECT "{col}"::BIGINT {alias} FROM "{table}"')
            if not parts:
                return None
            return " UNION ".join(parts)

        def check_entity_resolution(facts, dim_sql, alias, label):
            if dim_sql is None:
                return
            con.execute(
                f"CREATE OR REPLACE TEMP VIEW dim_{label} AS "
                f"SELECT DISTINCT {alias} FROM ({dim_sql}) WHERE {alias} IS NOT NULL AND {alias} <> 0")
            for table, candidates in facts:
                if table not in present:
                    continue
                col = pick_col(table, candidates)
                if not col:
                    continue
                unresolved = con.execute(
                    f'SELECT COUNT(*) FROM (SELECT DISTINCT "{col}"::BIGINT {alias} FROM "{table}" '
                    f'WHERE "{col}" IS NOT NULL AND "{col}" <> 0) x '
                    f"LEFT JOIN dim_{label} d ON x.{alias} = d.{alias} WHERE d.{alias} IS NULL").fetchone()[0]
                total = con.execute(
                    f'SELECT COUNT(DISTINCT "{col}") FROM "{table}" '
                    f'WHERE "{col}" IS NOT NULL AND "{col}" <> 0').fetchone()[0]
                if unresolved and total:
                    share = unresolved / total
                    if unresolved >= 20 and share > 0.02:
                        problems.append(
                            f"{table}: {unresolved} of {total} distinct {label} ids resolve to no name "
                            "in any name-carrying dimension table — entity anchors for these ids cannot "
                            "be narrated; seed the dimension or drop the rows")

        check_entity_resolution(
            player_facts, build_dim(player_dim_sources, "pid"), "pid", "player")
        check_entity_resolution(
            team_facts, build_dim(team_dim_sources, "tid"), "tid", "team")


        problems.extend(check_salary_team_attribution(con))
        problems.extend(check_money_value_invariants(con))
        problems.extend(check_draft_pick_invariants(con))
        problems.extend(check_team_identity_invariants(con))
        problems.extend(check_referential_range_invariants(con))
        problems.extend(check_shot_combine_contract_invariants(con))
        problems.extend(check_shot_geometry_invariants(con))
        problems.extend(check_boxscore_coverage_invariants(con))
        from datetime import date as _date
        from shared.tools._core import completed_season_for_date as _csd
        problems.extend(check_grain_rollover_invariants(
            con, completed=_csd(_date.today()) or ""))

        from scripts.totals_consistency import (
            check_player_min_consistency,
            check_player_pts_consistency,
            check_team_pts_min_consistency,
            check_team_poss_consistency,
        )
        for consistency_rows in (
                check_player_pts_consistency(con),
                check_player_min_consistency(con),
                check_team_pts_min_consistency(con),
                check_team_poss_consistency(con)):
            problems.extend(consistency_rows)

        return problems
    finally:
        con.close()
