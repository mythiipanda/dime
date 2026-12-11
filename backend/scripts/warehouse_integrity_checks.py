from warehouse_invariants import *


def check_referential_range_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}

    if "silver_playoffs" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_playoffs"').fetchall()}
        if "TEAM_ABBREVIATION" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                'SELECT DISTINCT TEAM_ABBREVIATION FROM silver_playoffs'
                ' WHERE TEAM_ABBREVIATION IS NOT NULL').fetchall()
                if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"silver_playoffs: TEAM_ABBREVIATION values outside the"
                    f" canonical 30-team tricodes: {bad[:6]}")
        if "WL" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT WL FROM silver_playoffs WHERE WL IS NOT NULL"
                ).fetchall() if str(r[0]) not in ("W", "L")})
            if bad:
                problems.append(
                    f"silver_playoffs: WL values outside {{W, L}}: {bad[:6]}")
        counting = [c for c in ("PTS", "MIN", "FGM", "FGA", "FG3M", "FG3A",
                                "FTM", "FTA", "OREB", "REB", "AST", "STL",
                                "BLK", "TOV", "PF") if c in cols]
        if counting:
            cond = " OR ".join(f'"{c}" < 0' for c in counting)
            n = con.execute(
                f"SELECT COUNT(*) FROM silver_playoffs WHERE {cond}").fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} rows with negative counting stats")
        for make, att in (("FGM", "FGA"), ("FG3M", "FG3A"), ("FTM", "FTA")):
            if make in cols and att in cols:
                n = con.execute(
                    f'SELECT COUNT(*) FROM silver_playoffs WHERE "{make}" > "{att}"'
                    ).fetchone()[0]
                if n:
                    problems.append(
                        f"silver_playoffs: {n} rows with {make} > {att}"
                        f" (makes exceed attempts)")
        for pct in sorted(c for c in cols if c.endswith("_PCT")):
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_playoffs WHERE "{pct}" < 0 OR'
                f' "{pct}" > 1').fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} rows with {pct} outside [0, 1]")
        if {"GAME_ID", "TEAM_ID"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT GAME_ID || '|' || TEAM_ID)"
                " FROM silver_playoffs").fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} duplicate (GAME_ID, TEAM_ID) rows")

    if "silver_standings" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_standings"').fetchall()}
        if "Conference" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT Conference FROM silver_standings"
                " WHERE Conference IS NOT NULL").fetchall()
                if str(r[0]) not in ("East", "West")})
            if bad:
                problems.append(
                    f"silver_standings: Conference values outside"
                    f" {{East, West}}: {bad[:6]}")
        if "PlayoffRank" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE PlayoffRank"
                " IS NOT NULL AND (PlayoffRank < 1 OR PlayoffRank > 15)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with PlayoffRank outside [1, 15]")
        if {"WINS", "LOSSES"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE WINS < 0 OR"
                " LOSSES < 0 OR WINS + LOSSES > 82").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with negative or impossible"
                    f" WINS/LOSSES records")
        if "WinPCT" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE WinPCT < 0 OR"
                " WinPCT > 1").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with WinPCT outside [0, 1]")
        if {"SeasonID", "TeamID"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT SeasonID || '|' || TeamID)"
                " FROM silver_standings").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} duplicate (SeasonID, TeamID) rows")

    if "silver_prospect_stats" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_prospect_stats"').fetchall()}
        counting = [c for c in ("GP", "PTS", "REB", "AST") if c in cols]
        if counting:
            cond = " OR ".join(f'"{c}" < 0' for c in counting)
            n = con.execute(
                f"SELECT COUNT(*) FROM silver_prospect_stats WHERE {cond}").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} rows with negative"
                    f" GP/PTS/REB/AST")
        if "TS_PCT" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_prospect_stats WHERE TS_PCT < 0"
                " OR TS_PCT > 1.5").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} rows with TS_PCT outside"
                    f" [0, 1.5]")
        if "_season" in cols:
            bad = con.execute(
                "SELECT COUNT(*) FROM silver_prospect_stats WHERE _season"
                " IS NOT NULL AND (length(CAST(_season AS VARCHAR)) != 4 OR"
                " TRY_CAST(_season AS INTEGER) IS NULL OR"
                " CAST(_season AS INTEGER) < 1996 OR"
                " CAST(_season AS INTEGER) > 2035)").fetchone()[0]
            if bad:
                problems.append(
                    f"silver_prospect_stats: {bad} rows with implausible"
                    f" _season year bounds")
        if {"PLAYER_NAME", "_season", "TEAM"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT PLAYER_NAME || '|' ||"
                " _season || '|' || TEAM) FROM silver_prospect_stats").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} duplicate"
                    f" (PLAYER_NAME, _season, TEAM) rows — mid-season transfers"
                    f" across distinct teams are legitimate and excluded")
    return problems



def check_grain_rollover_invariants(con, completed: str = "") -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_player_gamelogs" in present:
        gcols = {r[0] for r in con.execute('DESCRIBE "silver_player_gamelogs"').fetchall()}
        if "Player_ID" in gcols and "GAME_DATE" in gcols and "_season" in gcols:
            for (season,) in con.execute(
                    "SELECT DISTINCT _season FROM silver_player_gamelogs").fetchall():
                dupes = con.execute(
                    'SELECT COUNT(*) - COUNT(DISTINCT ("Player_ID", "GAME_DATE")) '
                    "FROM silver_player_gamelogs WHERE _season = ?",
                    [season]).fetchone()[0]
                if dupes:
                    problems.append(
                        f"silver_player_gamelogs: {dupes} duplicate "
                        f"(Player_ID, GAME_DATE) rows in {season} — cross-source "
                        "double-count (consumers aggregating without a _source "
                        "filter double the season)")
        if "Game_ID" in gcols:
            bad_ids = con.execute(
                "SELECT COUNT(*) FROM silver_player_gamelogs "
                "WHERE \"Game_ID\" NOT LIKE '00%'").fetchone()[0]
            if bad_ids:
                problems.append(
                    f"silver_player_gamelogs: {bad_ids} rows with non-canonical "
                    "Game_ID (not '00'-prefixed nba_api format) — multi-source "
                    "vocabulary contamination; the normalize_gamelog_game_ids "
                    "migration must run before validation")
    if "silver_hist_hustle" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_hustle"').fetchall()}
        if "per_mode" in cols:
            bad = con.execute(
                "SELECT COUNT(*) FROM silver_hist_hustle WHERE per_mode != 'pergame'"
            ).fetchone()[0]
            if bad:
                problems.append(
                    f"silver_hist_hustle: {bad} rows with per_mode != 'pergame' "
                    "— grain contamination (totals parquet mixed into the "
                    "canonical pergame table)")
    if "silver_rapm_prior" in present and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_rapm_prior"').fetchall()}:
        thin = con.execute(
            "SELECT _season, COUNT(*) n FROM silver_rapm_prior "
            "GROUP BY 1 HAVING n < 100"
        ).fetchall()
        for season, n in thin:
            problems.append(
                f"silver_rapm_prior: only {n} rows for {season} "
                "(ridge minimum is 100) — partial seed")
        if completed:
            row = con.execute(
                "SELECT MAX(_season) FROM silver_rapm_prior").fetchone()
            if row and row[0] and str(row[0]) < completed:
                problems.append(
                    f"silver_rapm_prior: coverage ends {row[0]}, completed "
                    f"season is {completed} — rollover-stale priors")
    if "silver_hist_pbp" in present and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
        thin = con.execute(
            "SELECT _season, COUNT(*) n FROM silver_hist_pbp "
            "GROUP BY 1 HAVING n < 400000"
        ).fetchall()
        for season, n in thin:
            problems.append(
                f"silver_hist_pbp: only {n} rows for {season} "
                "(full seasons carry 600k+) — partial season ingest")
        if "game_id" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
            implied = (
                "('20' || SUBSTRING(game_id, 4, 2) || '-' || "
                "LPAD(CAST((CAST(SUBSTRING(game_id, 4, 2) AS INTEGER) + 1) % 100 "
                "AS VARCHAR), 2, '0'))"
            )
            mistagged = con.execute(
                f'SELECT COUNT(*) FROM "silver_hist_pbp" '
                "WHERE game_id IS NOT NULL "
                "AND LENGTH(CAST(game_id AS VARCHAR)) >= 5 "
                "AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006') "
                f"AND _season != {implied}"
            ).fetchone()[0]
            if "season" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
                end_year = ("(2001 + CAST(SUBSTRING(game_id, 4, 2) AS INTEGER))")
                stale_season = con.execute(
                    f'SELECT COUNT(*) FROM "silver_hist_pbp" '
                    "WHERE game_id IS NOT NULL "
                    "AND LENGTH(CAST(game_id AS VARCHAR)) >= 5 "
                    "AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006') "
                    "AND season IS NOT NULL "
                    f"AND season != {end_year}"
                ).fetchone()[0]
                if stale_season:
                    problems.append(
                        f"silver_hist_pbp: {stale_season} rows where integer season "
                        "disagrees with the end-year encoded in game_id — "
                        "retag migration must realign the season column")

            if mistagged:
                problems.append(
                    f"silver_hist_pbp: {mistagged} rows whose _season "
                    "disagrees with the season encoded in game_id — "
                    "off-by-one seeder mistag regression; the retag migration "
                    "must run before validation")
    if "silver_playtypes" in present and completed and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_playtypes"').fetchall()}:
        row = con.execute(
            "SELECT MAX(_season) FROM silver_playtypes").fetchone()
        if row and row[0] and str(row[0]) < completed:
            problems.append(
                f"silver_playtypes: coverage ends {row[0]}, completed "
                f"season is {completed} — rollover-stale playtypes")
        cols = {r[0] for r in con.execute('DESCRIBE "silver_playtypes"').fetchall()}
        kind_col = next(
                (c for c in cols
                 if c.lower() in ("subject_kind", "kind", "type_grouping")),
                None)
        if kind_col:
            distinct = con.execute(
                f'SELECT COUNT(DISTINCT "{kind_col}") FROM silver_playtypes'
            ).fetchone()[0]
            if distinct < 2:
                problems.append(
                    f"silver_playtypes: only {distinct} distinct {kind_col} "
                    "values — player/team coverage incomplete")
    if "silver_schedule" in present and \
            "team_abbreviation" in {r[0] for r in con.execute('DESCRIBE "silver_schedule"').fetchall()}:
        from shared.tools._core import current_season
        in_flight = current_season() or ""
        rows = con.execute(
            "SELECT _season, COUNT(DISTINCT team_abbreviation) FROM "
            "silver_schedule GROUP BY 1 ORDER BY 1").fetchall()
        for season, teams in rows:
            if season == in_flight:
                continue
            if teams != 30:
                problems.append(
                    f"silver_schedule: only {teams}/30 distinct teams for "
                    f"{season} — silent per-team seed drop (ESPN tricode "
                    "aliases diverge from NBA abbreviations for exactly "
                    "GS/NO/NY/SA/UTAH/WSH; check the alias map)")
        stale = con.execute(
            "SELECT team_abbreviation, COUNT(*) FROM silver_schedule "
            "WHERE team_abbreviation IN ('GS','NO','NY','SA','UTAH','WSH') "
            "GROUP BY 1 ORDER BY 2 DESC LIMIT 5").fetchall()
        for abbr, n in stale:
            problems.append(
                f"silver_schedule: {n} rows tagged '{abbr}' — stale ESPN-vocab "
                "abbreviation leaking into the canonical nba_api vocabulary; "
                "delete the stale-entity rows and reseed the affected teams")
    return problems


def check_boxscore_coverage_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_boxscores" not in present or "silver_hist_shots" not in present:
        return problems
    box_cols = {r[0] for r in con.execute('DESCRIBE "silver_boxscores"').fetchall()}
    shot_cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_shots"').fetchall()}
    if "GAME_ID" not in box_cols or "game_id" not in shot_cols:
        return problems
    rows = con.execute(
        "SELECT b._season, b.games, s.games FROM "
        "(SELECT _season, COUNT(DISTINCT GAME_ID) games FROM silver_boxscores "
        "GROUP BY 1) b JOIN "
        "(SELECT _season, COUNT(DISTINCT game_id) games FROM silver_hist_shots "
        "GROUP BY 1) s ON b._season = s._season").fetchall()
    from shared.tools._core import current_season
    in_flight = current_season() or ""
    for season, box_games, shot_games in rows:
        if season == in_flight:
            continue
        if not shot_games:
            continue
        ratio = box_games / shot_games
        if ratio < 0.9:
            problems.append(
                f"silver_boxscores: only {box_games}/{shot_games} games "
                f"for {season} ({ratio:.0%} of shot-coverage) — "
                "season-rollover backfill gap; run backfill.py for the "
                "missing tail before publish")
    return problems


SHOT_GEOMETRY_SCHEMAS = {
    "silver_hist_shots": ("x_legacy", "y_legacy", "shot_distance", "shot_zone_basic"),
    "silver_shots": ("LOC_X", "LOC_Y", "SHOT_DISTANCE", "SHOT_ZONE_BASIC"),
}


def check_shot_geometry_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table, (xcol, ycol, dcol, zcol) in SHOT_GEOMETRY_SCHEMAS.items():
        if table not in present:
            continue
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        if not {xcol, ycol, dcol} <= cols:
            continue
        suspicious = con.execute(
            f'SELECT COUNT(*) FROM "{table}" '
            f'WHERE "{dcol}" = 0 '
            f'AND sqrt("{xcol}" * "{xcol}" + "{ycol}" * "{ycol}") / 10.0 >= 5'
        ).fetchone()[0]
        if suspicious:
            problems.append(
                f"{table}: {suspicious} rows with {dcol} = 0 "
                "at 5+ derived feet — zero-distance corruption (upstream "
                "sportsdataverse artifact); patch via hist_shot_geometry")
        if zcol in cols:
            null_zones = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f'WHERE "{zcol}" IS NULL').fetchone()[0]
            if null_zones:
                problems.append(
                    f"{table}: {null_zones} rows with NULL "
                    f"{zcol} — zone derivation must cover every row")
            known = ("Above the Break 3", "Backcourt", "In The Paint (Non-RA)",
                     "Left Corner 3", "Mid-Range", "Restricted Area", "Right Corner 3")
            ph = ",".join("?" * len(known))
            unknown = con.execute(
                f'SELECT "{zcol}", COUNT(*) FROM "{table}" '
                f'WHERE "{zcol}" IS NOT NULL AND "{zcol}" NOT IN ({ph}) '
                f'GROUP BY 1 ORDER BY 2 DESC LIMIT 5', list(known)).fetchall()
            for label, n in unknown:
                problems.append(
                    f"{table}: {n} rows with unrecognized {zcol} "
                    f"'{label}' — upstream taxonomy drift; update the known-zone "
                    "set and downstream zone mapping deliberately")
    return problems


def check_hist_shot_contract_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_hist_shots" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_shots"').fetchall()}
        if "team_id" in cols:
            bad = sorted({int(r[0]) for r in con.execute(
                "SELECT DISTINCT team_id FROM silver_hist_shots"
                " WHERE team_id IS NOT NULL").fetchall()
                if int(r[0]) not in TEAM_IDS_30})
            if bad:
                problems.append(
                    f"silver_hist_shots: team_id values outside the 30"
                    f" franchise ids: {bad[:6]}")
        if "shot_value" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT shot_value FROM silver_hist_shots"
                " WHERE shot_value IS NOT NULL").fetchall()
                if str(r[0]) not in ("2", "3")})
            if bad:
                problems.append(
                    f"silver_hist_shots: shot_value outside {{2, 3}}: {bad[:6]}")
        if "shot_result" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT shot_result FROM silver_hist_shots"
                " WHERE shot_result IS NOT NULL").fetchall()
                if str(r[0]) not in ("Made", "Missed")})
            if bad:
                problems.append(
                    f"silver_hist_shots: shot_result outside"
                    f" {{Made, Missed}}: {bad[:6]}")
        if "shot_distance" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_shots WHERE shot_distance < 0"
                ).fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_shots: {n} rows with negative shot_distance")
        if "period" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_shots WHERE period < 1 OR"
                " period > 10").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_shots: {n} rows with period outside [1, 10]"
                    f" (overtime periods up to 6OT are legitimate)")
        key_cols = ["game_id", "period", "clock", "person_id", "description"]
        extra = [c for c in ("season_type_id", "_season") if c in cols]
        if all(c in cols for c in key_cols):
            expr = " || '|' || ".join(
                f"COALESCE(CAST({c} AS VARCHAR), '')" for c in key_cols + extra)
            n = con.execute(
                f"SELECT COUNT(*) - COUNT(DISTINCT {expr}) FROM silver_hist_shots"
                ).fetchone()[0]
            if n > SHOTS_DUPE_LEGACY_CEILING:
                problems.append(
                    f"silver_hist_shots: {n} duplicate shot rows on"
                    f" (game_id, period, clock, person_id, description) exceeds"
                    f" legacy ceiling {SHOTS_DUPE_LEGACY_CEILING} —"
                    f" double-seeded play-by-play events")
    return problems


def check_combine_contract_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_combine" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_combine"').fetchall()}
        pairs = sorted({c[:-len("_MADE")] for c in cols if c.endswith("_MADE")
                        and c[:-len("_MADE")] + "_ATTEMPT" in cols})
        for prefix in pairs:
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_combine WHERE "{prefix}_MADE" >'
                f' "{prefix}_ATTEMPT"').fetchone()[0]
            if n:
                problems.append(
                    f"silver_combine: {n} rows with {prefix}_MADE exceeding"
                    f" {prefix}_ATTEMPT")
        measure_cols = [c for c in ("HEIGHT_WO_SHOES", "WEIGHT", "WINGSPAN",
                                    "STANDING_REACH", "HAND_LENGTH",
                                    "HAND_WIDTH") if c in cols]
        for c in measure_cols:
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_combine WHERE'
                f' TRY_CAST("{c}" AS DOUBLE) IS NOT NULL AND'
                f' TRY_CAST("{c}" AS DOUBLE) <= 0').fetchone()[0]
            if n:
                problems.append(
                    f"silver_combine: {n} rows with non-positive {c}")
        plausibility = {"HEIGHT_WO_SHOES": (60.0, 100.0),
                        "WEIGHT": (100.0, 400.0),
                        "WINGSPAN": (60.0, 110.0),
                        "STANDING_REACH": (70.0, 130.0)}
        name_col = "PLAYER_NAME" if "PLAYER_NAME" in cols else "NULL"
        for c, (lo, hi) in plausibility.items():
            if c not in cols:
                continue
            rows = con.execute(
                f'SELECT {name_col}, "{c}" FROM silver_combine WHERE'
                f' TRY_CAST("{c}" AS DOUBLE) IS NOT NULL AND'
                f' (TRY_CAST("{c}" AS DOUBLE) < {lo} OR'
                f' TRY_CAST("{c}" AS DOUBLE) > {hi}) LIMIT 5').fetchall()
            if rows:
                problems.append(
                    f"silver_combine: {c} outside the plausible"
                    f" {lo}..{hi} range (unit error or source typo)"
                    f" — examples: {rows}")
        pct_cols = sorted(c for c in cols if c.endswith("_PCT")
                          and not c.startswith("BODY_FAT"))
        if pct_cols:
            nullish = []
            for c in pct_cols:
                n = con.execute(
                    f'SELECT COUNT("{c}") FROM silver_combine').fetchone()[0]
                if n == 0:
                    nullish.append(c)
            if len(nullish) == len(pct_cols) and pct_cols:
                problems.append(
                    f"silver_combine: every shooting-drill percentage column"
                    f" entirely NULL — derived percentages never seeded")
    return problems


def check_hist_draft_contract_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_hist_draft" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_draft"').fetchall()}
        if "ROUND_NUMBER" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_draft WHERE ROUND_NUMBER"
                " IS NOT NULL AND ROUND_NUMBER NOT IN (1, 2)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} rows with ROUND_NUMBER outside"
                    f" {{1, 2}}")
        if "OVERALL_PICK" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_draft WHERE"
                " TRY_CAST(OVERALL_PICK AS INTEGER) IS NOT NULL AND"
                " (TRY_CAST(OVERALL_PICK AS INTEGER) < 1 OR"
                " TRY_CAST(OVERALL_PICK AS INTEGER) > 60)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} rows with OVERALL_PICK outside"
                    f" [1, 60]")
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT DRAFT_YEAR || '|' ||"
                " CAST(OVERALL_PICK AS VARCHAR)) FROM silver_hist_draft"
                " WHERE OVERALL_PICK IS NOT NULL AND"
                " CAST(OVERALL_PICK AS VARCHAR) <> ''").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} duplicate"
                    f" (DRAFT_YEAR, OVERALL_PICK) rows")
        if "TEAM_ID" in cols:
            bad = sorted({int(r[0]) for r in con.execute(
                "SELECT DISTINCT TRY_CAST(TEAM_ID AS INTEGER) FROM"
                " silver_hist_draft WHERE TRY_CAST(TEAM_ID AS INTEGER)"
                " IS NOT NULL").fetchall()
                if int(r[0]) not in TEAM_IDS_30})
            if bad:
                problems.append(
                    f"silver_hist_draft: TEAM_ID values outside the 30"
                    f" franchise ids: {bad[:6]}")
    return problems


def check_contracts_contract_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_contracts" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_contracts"').fetchall()}
        if {"PLAYER_NAME", "TEAM", "SEASON_YEAR", "SALARY"} <= cols:
            expr = ("COALESCE(CAST(PLAYER_NAME AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(TEAM AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(SEASON_YEAR AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(SALARY AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(CONTRACT_SOURCE AS VARCHAR), '')")
            n = con.execute(
                f"SELECT COUNT(*) - COUNT(DISTINCT {expr}) FROM silver_contracts"
                ).fetchone()[0]
            if n:
                problems.append(
                    f"silver_contracts: {n} exact-duplicate rows on"
                    f" (PLAYER_NAME, TEAM, SEASON_YEAR, SALARY,"
                    f" CONTRACT_SOURCE) — double-seeded contract rows")
    return problems


def check_transactions_contract_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_transactions" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_transactions"').fetchall()}
        if "team" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT team FROM silver_transactions WHERE team"
                " IS NOT NULL AND length(CAST(team AS VARCHAR)) = 3").fetchall()
                if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"silver_transactions: team values outside the canonical"
                    f" 30-team tricodes: {bad[:6]}")
    return problems


def check_prospect_rate_invariants(con, present) -> list[str]:
    problems: list[str] = []
    if "silver_prospect_stats" not in present:
        return problems
    cols = {r[0] for r in con.execute(
        'DESCRIBE "silver_prospect_stats"').fetchall()}
    rate_cols = [c for c in ("TS_PCT", "USG", "PTS") if c in cols]
    for c in rate_cols:
        n = con.execute(
            f'SELECT COUNT(*) FROM silver_prospect_stats WHERE'
            f' TRY_CAST("{c}" AS DOUBLE) < 0').fetchone()[0]
        if n:
            problems.append(
                f"silver_prospect_stats: {n} rows with negative {c}"
                " — rates are non-negative by construction")
    if {"TS_PCT", "PTS", "GP"} <= cols:
        rows = con.execute(
            "SELECT PLAYER_NAME, TEAM, GP, PTS, TS_PCT, _season FROM"
            " silver_prospect_stats WHERE TRY_CAST(TS_PCT AS DOUBLE) > 0.95"
            " AND TRY_CAST(PTS AS DOUBLE) * TRY_CAST(GP AS DOUBLE) >= 100"
            " LIMIT 5").fetchall()
        if rows:
            problems.append(
                "silver_prospect_stats: season-aggregate TS_PCT above 0.95 at"
                " real volume (100+ total points) is impossible — small-sample"
                " bench rows legitimately spike, high-volume rows mean corrupted"
                f" denominators — examples: {rows}")
    if {"USG", "PTS", "GP"} <= cols:
        rows = con.execute(
            "SELECT PLAYER_NAME, TEAM, GP, PTS, USG, _season FROM"
            " silver_prospect_stats WHERE TRY_CAST(USG AS DOUBLE) > 45.0"
            " AND TRY_CAST(PTS AS DOUBLE) * TRY_CAST(GP AS DOUBLE) >= 100"
            " LIMIT 5").fetchall()
        if rows:
            problems.append(
                "silver_prospect_stats: season-aggregate USG above 45 at real"
                " volume (100+ total points) — small-sample bench rows"
                " legitimately spike, high-volume rows mean corrupted"
                f" possession denominators — examples: {rows}")
    return problems


def check_shot_combine_contract_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    problems.extend(check_hist_shot_contract_invariants(con, present))
    problems.extend(check_combine_contract_invariants(con, present))
    problems.extend(check_hist_draft_contract_invariants(con, present))
    problems.extend(check_contracts_contract_invariants(con, present))
    problems.extend(check_transactions_contract_invariants(con, present))
    problems.extend(check_prospect_rate_invariants(con, present))
    return problems
