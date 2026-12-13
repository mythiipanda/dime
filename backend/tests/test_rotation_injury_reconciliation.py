import pytest

pytestmark = [pytest.mark.canonical_warehouse]

FORWARD_QUARANTINE = {
    ("2017-18", "0021700558", 1277),
    ("2017-18", "0021700553", 2794),
    ("2021-22", "0022100126", 1628415),
    ("2021-22", "0022100479", 202710),
    ("2021-22", "0022100283", 1630175),
    ("2022-23", "0022200344", 201145),
}

REVERSE_QUARANTINE = {
    ("2021-22", "0022100283", 1628539),
}

MINUTES_TOLERANCE_SEC = 120
MINUTES_MIN_COMPLIANCE = 0.93
LINEUP_TOLERANCE_MIN = 2.0
LINEUP_MIN_COMPLIANCE = 0.90
SIGNIFICANT_MINUTES_SEC = 600

STINT_PLAYER_EXPANSION = """
SELECT _season, game_id, home_abbr AS abbr, duration_sec,
    unnest([home_player_1, home_player_2, home_player_3, home_player_4, home_player_5]) AS pid
FROM silver_stints WHERE _season IN ({seasons})
UNION ALL
SELECT _season, game_id, away_abbr AS abbr, duration_sec,
    unnest([away_player_1, away_player_2, away_player_3, away_player_4, away_player_5]) AS pid
FROM silver_stints WHERE _season IN ({seasons})
"""

BOXSCORE_MINUTES_SEC = (
    "CAST(SPLIT_PART(b.minutes, ':', 1) AS DOUBLE) * 60"
    " + CAST(SPLIT_PART(b.minutes, ':', 2) AS DOUBLE)"
)


@pytest.fixture()
def wh(canonical_warehouse):
    from shared import store
    con = store.connect(read_only=True)
    yield con


@pytest.fixture()
def overlap_seasons(wh):
    rows = wh.execute(
        "SELECT DISTINCT b._season FROM silver_boxscores b "
        "WHERE b._season IN (SELECT DISTINCT _season FROM silver_stints) "
        "AND b._season >= '2015-16' ORDER BY 1"
    ).fetchall()
    seasons = [r[0] for r in rows]
    assert len(seasons) >= 10, "boxscore/stint season overlap shrank"
    return seasons


def season_list(seasons):
    return ", ".join(f"'{s}'" for s in seasons)


def test_games_missed_arithmetic_exact(wh):
    total, compliant = wh.execute(
        "SELECT COUNT(*), "
        "SUM(CASE WHEN GAMES_MISSED = GREATEST(0, TEAM_GP - GP) THEN 1 ELSE 0 END) "
        "FROM silver_games_missed"
    ).fetchone()
    assert total and total > 10000, "games_missed coverage shrank"
    assert compliant == total, (
        f"{total - compliant} rows violate GAMES_MISSED = max(0, TEAM_GP - GP)")


def test_games_missed_bounds(wh):
    bad = wh.execute(
        "SELECT COUNT(*) FROM silver_games_missed WHERE "
        "GAMES_MISSED < 0 OR GP < 0 OR TEAM_GP <= 0 OR GP > TEAM_GP + 3 OR "
        "AVAILABILITY_PCT < 0 OR (AVAILABILITY_PCT > 100 AND GP <= TEAM_GP)"
    ).fetchone()[0]
    assert bad == 0, f"{bad} games_missed rows outside plausible bounds"


def test_games_missed_availability_matches_played_share(wh):
    bad = wh.execute(
        "SELECT COUNT(*) FROM silver_games_missed WHERE "
        "ABS(AVAILABILITY_PCT - 100.0 * GP / TEAM_GP) > 0.15"
    ).fetchone()[0]
    assert bad == 0, (
        f"{bad} games_missed rows where AVAILABILITY_PCT disagrees with 100*GP/TEAM_GP")


def test_stint_game_lengths_exact(wh):
    total, clean = wh.execute(
        """
        WITH gl AS (
            SELECT _season, game_id, SUM(duration_sec) / 60.0 gm
            FROM silver_stints GROUP BY 1, 2
        )
        SELECT COUNT(*),
            SUM(CASE WHEN gm = 48.0 OR (gm > 48.0 AND (gm - 48.0) % 5.0 = 0) THEN 1 ELSE 0 END)
        FROM gl
        """
    ).fetchone()
    assert total and total > 10000, "stint game coverage shrank"
    assert clean == total, (
        f"{total - clean} games do not sum to regulation plus whole overtime periods")


def test_stint_players_present_in_boxscores(wh, overlap_seasons):
    expansion = STINT_PLAYER_EXPANSION.format(seasons=season_list(overlap_seasons))
    rows = wh.execute(
        f"""
        WITH sp AS (
            SELECT _season, game_id, pid, MIN(abbr) abbr
            FROM ({expansion}) s GROUP BY 1, 2, 3
        )
        SELECT sp._season, sp.game_id, sp.pid
        FROM sp
        LEFT JOIN silver_boxscores b
          ON b.GAME_ID = sp.game_id AND b.PLAYER_ID = sp.pid AND b._season = sp._season
        WHERE b.PLAYER_ID IS NULL
        """
    ).fetchall()
    unexpected = [r for r in rows if (r[0], r[1], r[2]) not in FORWARD_QUARANTINE]
    assert not unexpected, (
        f"{len(unexpected)} stint player-game rows missing from boxscores "
        f"beyond the {len(FORWARD_QUARANTINE)} quarantined rows: {unexpected[:5]}")


def test_stint_team_matches_boxscore_team(wh, overlap_seasons):
    expansion = STINT_PLAYER_EXPANSION.format(seasons=season_list(overlap_seasons))
    total, mismatched = wh.execute(
        f"""
        WITH sp AS (
            SELECT _season, game_id, pid, MIN(abbr) abbr
            FROM ({expansion}) s GROUP BY 1, 2, 3
        )
        SELECT COUNT(*),
            SUM(CASE WHEN b.teamTricode IS NOT NULL AND b.teamTricode != sp.abbr THEN 1 ELSE 0 END)
        FROM sp
        JOIN silver_boxscores b
          ON b.GAME_ID = sp.game_id AND b.PLAYER_ID = sp.pid AND b._season = sp._season
        """
    ).fetchone()
    assert total and total > 200000, "join coverage shrank"
    assert mismatched == 0, (
        f"{mismatched} player-game rows where stint team differs from boxscore team")


def test_significant_minutes_players_appear_in_stints(wh, overlap_seasons):
    seasons = season_list(overlap_seasons)
    rows = wh.execute(
        f"""
        WITH sp AS (
            SELECT s._season, s.game_id, s.pid FROM (
                SELECT _season, game_id,
                    unnest([home_player_1, home_player_2, home_player_3, home_player_4, home_player_5]) AS pid
                FROM silver_stints WHERE _season IN ({seasons})
                UNION ALL
                SELECT _season, game_id,
                    unnest([away_player_1, away_player_2, away_player_3, away_player_4, away_player_5]) AS pid
                FROM silver_stints WHERE _season IN ({seasons})
            ) s GROUP BY 1, 2, 3
        ),
        bx AS (
            SELECT b._season, b.GAME_ID, b.PLAYER_ID, {BOXSCORE_MINUTES_SEC} AS secs
            FROM silver_boxscores b
            WHERE b._season IN ({seasons})
              AND b.minutes IS NOT NULL AND b.minutes LIKE '%:%' AND b.minutes != '0:00'
        )
        SELECT bx._season, bx.GAME_ID, bx.PLAYER_ID
        FROM bx
        LEFT JOIN sp ON sp.game_id = bx.GAME_ID AND sp.pid = bx.PLAYER_ID AND sp._season = bx._season
        WHERE sp.pid IS NULL AND bx.secs >= {SIGNIFICANT_MINUTES_SEC}
          AND bx.GAME_ID IN (SELECT DISTINCT game_id FROM silver_stints st WHERE st._season = bx._season)
        """
    ).fetchall()
    unexpected = [r for r in rows if (r[0], r[1], r[2]) not in REVERSE_QUARANTINE]
    evaluated = wh.execute(
        f"""
        SELECT COUNT(*) FROM silver_boxscores b
        WHERE b._season IN ({seasons})
          AND b.minutes IS NOT NULL AND b.minutes LIKE '%:%' AND b.minutes != '0:00'
          AND {BOXSCORE_MINUTES_SEC} >= {SIGNIFICANT_MINUTES_SEC}
        """
    ).fetchone()[0]
    assert evaluated > 200000, "significant-minutes sample shrank"
    assert not unexpected, (
        f"{len(unexpected)} players with 10+ boxscore minutes missing from stints "
        f"beyond the quarantined row: {unexpected[:5]}")


def test_player_minutes_stint_boxscore_tolerance(wh, overlap_seasons):
    seasons = season_list(overlap_seasons)
    rows = wh.execute(
        f"""
        WITH sp AS (
            SELECT s._season, s.game_id, s.pid, SUM(s.duration_sec) secs FROM (
                SELECT _season, game_id, duration_sec,
                    unnest([home_player_1, home_player_2, home_player_3, home_player_4, home_player_5]) AS pid
                FROM silver_stints WHERE _season IN ({seasons})
                UNION ALL
                SELECT _season, game_id, duration_sec,
                    unnest([away_player_1, away_player_2, away_player_3, away_player_4, away_player_5]) AS pid
                FROM silver_stints WHERE _season IN ({seasons})
            ) s GROUP BY 1, 2, 3
        ),
        bx AS (
            SELECT b._season, b.GAME_ID, b.PLAYER_ID, {BOXSCORE_MINUTES_SEC} AS bsecs
            FROM silver_boxscores b
            WHERE b._season IN ({seasons}) AND b.minutes IS NOT NULL AND b.minutes LIKE '%:%'
        )
        SELECT sp._season, COUNT(*) n,
            SUM(CASE WHEN ABS(sp.secs - bx.bsecs) <= {MINUTES_TOLERANCE_SEC} THEN 1 ELSE 0 END) within_tol
        FROM sp JOIN bx ON bx.GAME_ID = sp.game_id AND bx.PLAYER_ID = sp.pid AND bx._season = sp._season
        GROUP BY 1
        """
    ).fetchall()
    assert rows, "no overlapping player-game minutes to compare"
    for season, n, within_tol in rows:
        assert n > 10000, f"{season}: sample too small ({n})"
        share = within_tol / n
        assert share >= MINUTES_MIN_COMPLIANCE, (
            f"{season}: only {share:.3f} of player-games within "
            f"{MINUTES_TOLERANCE_SEC}s between stints and boxscores "
            f"(need {MINUTES_MIN_COMPLIANCE}); {n - within_tol} rows outside tolerance")


def test_lineup_unit_minutes_majority_agree(wh):
    seasons = [
        r[0] for r in wh.execute(
            "SELECT DISTINCT s._season FROM silver_stints s "
            "WHERE s._season IN (SELECT DISTINCT _season FROM silver_lineups) "
            "ORDER BY 1 DESC LIMIT 3"
        ).fetchall()
    ]
    assert len(seasons) >= 2, "stint/lineup season overlap shrank"
    for season in seasons:
        n, within_tol = wh.execute(
            """
            WITH su AS (
                SELECT gid, abbr, SUM(dur) / 60.0 stint_mins FROM (
                    SELECT '-' || array_to_string(list_sort(
                            [home_player_1, home_player_2, home_player_3, home_player_4, home_player_5]), '-') || '-' AS gid,
                        home_abbr AS abbr, duration_sec dur
                    FROM silver_stints WHERE _season = ?
                    UNION ALL
                    SELECT '-' || array_to_string(list_sort(
                            [away_player_1, away_player_2, away_player_3, away_player_4, away_player_5]), '-') || '-' AS gid,
                        away_abbr AS abbr, duration_sec dur
                    FROM silver_stints WHERE _season = ?
                ) u GROUP BY 1, 2
            ),
            lu AS (
                SELECT GROUP_ID, TEAM_ABBREVIATION, MIN lineup_mins
                FROM silver_lineups WHERE _season = ?
            )
            SELECT COUNT(*) n,
                SUM(CASE WHEN ABS(su.stint_mins - lu.lineup_mins) <= ? THEN 1 ELSE 0 END) within_tol
            FROM su JOIN lu ON lu.GROUP_ID = su.gid AND lu.TEAM_ABBREVIATION = su.abbr
            """,
            [season, season, season, LINEUP_TOLERANCE_MIN],
        ).fetchone()
        assert n > 5000, f"{season}: matched lineup units sample too small ({n})"
        share = within_tol / n
        assert share >= LINEUP_MIN_COMPLIANCE, (
            f"{season}: only {share:.3f} of five-man units agree within "
            f"{LINEUP_TOLERANCE_MIN} minutes between stints and silver_lineups "
            f"(need {LINEUP_MIN_COMPLIANCE})")


def test_out_injury_players_absent_after_report_date(wh):
    total, after_report = wh.execute(
        """
        WITH out_entries AS (
            SELECT PLAYER, TRY_CAST(PERSON_ID AS BIGINT) pid,
                CAST(TRY_STRPTIME(REPLACE(REPORT_DATE, 'Z', ''), '%Y-%m-%dT%H:%M') AS DATE) rdate
            FROM silver_injury_entries WHERE STATUS = 'Out'
        ),
        bx AS (
            SELECT b.PLAYER_ID, CAST(g.game_date AS DATE) gdate
            FROM silver_boxscores b
            JOIN (
                SELECT DISTINCT game_id, game_date FROM silver_hist_gamelogs
                WHERE _season = '2026-27'
            ) g ON g.game_id = b.GAME_ID
            WHERE b._season = '2026-27'
              AND b.minutes IS NOT NULL AND b.minutes LIKE '%:%' AND b.minutes != '0:00'
        )
        SELECT COUNT(*) total,
            SUM(CASE WHEN bx.gdate > o.rdate THEN 1 ELSE 0 END) after_report
        FROM out_entries o JOIN bx ON bx.PLAYER_ID = o.pid
        """
    ).fetchone()
    assert total and total > 100, (
        "injury/boxscore join sample too small — check coverage before trusting a pass")
    assert after_report == 0, (
        f"{after_report} boxscore appearances by players listed Out "
        "in games played after their injury-report date")
