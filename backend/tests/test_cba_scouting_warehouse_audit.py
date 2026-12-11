import pytest

pytestmark = [pytest.mark.canonical_warehouse]


@pytest.fixture()
def wh(canonical_warehouse):
    from shared import store
    con = store.connect(read_only=True)
    yield con


def test_cap_room_thirty_teams_per_season(wh):
    rows = wh.execute(
        "SELECT _season, COUNT(DISTINCT TEAM) n FROM silver_cap_room GROUP BY 1"
    ).fetchall()
    assert rows, "silver_cap_room empty"
    for season, n in rows:
        assert n == 30, f"{season}: {n} teams, expected 30"


def test_cap_room_threshold_ordering(wh):
    rows = wh.execute(
        """SELECT TEAM, PROJECTED_CAP, PROJECTED_TAX, PROJECTED_APRON1, PROJECTED_APRON2
           FROM silver_cap_room"""
    ).fetchall()
    assert rows, "silver_cap_room empty"
    violations = [
        r for r in rows
        if r[1] is not None and r[2] is not None and r[3] is not None and r[4] is not None
        and not (r[1] < r[2] < r[3] < r[4])
    ]
    assert not violations, f"cap<tax<apron1<apron2 violated for {violations[:5]}"


def test_cap_room_nonnegative_committed_and_bounded_room(wh):
    rows = wh.execute(
        "SELECT TEAM, COMMITTED_SALARY, PROJECTED_ROOM, PROJECTED_CAP FROM silver_cap_room"
    ).fetchall()
    assert rows, "silver_cap_room empty"
    neg = [r for r in rows if r[1] is not None and r[1] < 0]
    assert not neg, f"negative committed salary {neg[:5]}"
    over = [
        r for r in rows
        if r[2] is not None and r[1] is not None and r[3] is not None
        and r[2] > r[3] + 1.0
    ]
    assert not over, f"projected room exceeds the cap itself {over[:5]}"


def test_cap_room_players_under_contract_bounds(wh):
    rows = wh.execute(
        "SELECT TEAM, PLAYERS_UNDER_CONTRACT FROM silver_cap_room"
    ).fetchall()
    assert rows, "silver_cap_room empty"
    bad = [r for r in rows if r[1] is not None and not (0 <= r[1] <= 21)]
    assert not bad, f"players-under-contract outside 0..21 (max roster+two-ways) {bad[:5]}"


def test_combine_measurements_plausible(wh):
    rows = wh.execute(
        """SELECT PLAYER_NAME, TRY_CAST(HEIGHT_WO_SHOES AS DOUBLE), TRY_CAST(WEIGHT AS DOUBLE), TRY_CAST(WINGSPAN AS DOUBLE), TRY_CAST(STANDING_REACH AS DOUBLE), TRY_CAST(BODY_FAT_PCT AS DOUBLE)
           FROM silver_combine WHERE HEIGHT_WO_SHOES IS NOT NULL"""
    ).fetchall()
    assert rows, "silver_combine empty"
    bad_height = [r for r in rows if not (66.0 <= r[1] <= 96.0)]
    assert not bad_height, f"implausible heights {bad_height[:5]}"
    bad_weight = [r for r in rows if r[2] is not None and not (140.0 <= r[2] <= 400.0)]
    assert not bad_weight, f"implausible weights {bad_weight[:5]}"
    bad_reach = [
        r for r in rows
        if r[4] is not None and not (r[1] + 6.0 <= r[4] <= r[1] + 36.0)
    ]
    assert not bad_reach, f"standing reach outside height+6..height+36 {bad_reach[:5]}"
    bad_bf = [r for r in rows if r[5] is not None and not (2.0 <= r[5] <= 30.0)]
    assert not bad_bf, f"body-fat outside 2..30% {bad_bf[:5]}"


def test_combine_wingspan_within_human_range_of_height(wh):
    rows = wh.execute(
        """SELECT PLAYER_NAME, HEIGHT_WO_SHOES, WINGSPAN FROM silver_combine
           WHERE HEIGHT_WO_SHOES IS NOT NULL AND WINGSPAN IS NOT NULL"""
    ).fetchall()
    assert rows, "no wingspan rows"
    bad = [r for r in rows if not (r[1] - 6.0 <= r[2] <= r[1] + 14.0)]
    assert not bad, f"wingspan outside height-6..height+12 {bad[:5]}"


def test_prospect_stats_rate_bounds(wh):
    rows = wh.execute(
        """SELECT PLAYER_NAME, TRY_CAST(GP AS DOUBLE), TRY_CAST(PTS AS DOUBLE), TRY_CAST(TS_PCT AS DOUBLE), TRY_CAST(USG AS DOUBLE), REB, AST FROM silver_prospect_stats
           WHERE GP IS NOT NULL"""
    ).fetchall()
    assert rows, "silver_prospect_stats empty"
    bad_gp = [r for r in rows if not (0 < r[1] <= 60)]
    assert not bad_gp, f"GP outside 1..60 {bad_gp[:5]}"
    bad_ts = [r for r in rows if r[3] is not None and (
        r[3] < 0.0 or (r[3] > 0.95 and r[2] is not None and r[1] is not None
                       and r[2] * r[1] >= 100))]
    assert not bad_ts, f"TS_PCT negative or above 0.95 at real volume {bad_ts[:5]}"
    bad_usg = [r for r in rows if r[4] is not None and (
        r[4] < 0.0 or (r[4] > 45.0 and r[2] is not None and r[1] is not None
                       and r[2] * r[1] >= 100))]
    assert not bad_usg, f"USG negative or above 45 at real volume {bad_usg[:5]}"
    bad_pts = [r for r in rows if r[2] is not None and not (0.0 <= r[2] <= 45.0)]
    assert not bad_pts, f"per-game PTS outside 0..45 {bad_pts[:5]}"


def test_prospect_stats_no_exact_duplicate_player_team_season(wh):
    rows = wh.execute(
        """SELECT PLAYER_NAME, TEAM, _season, COUNT(*) c FROM silver_prospect_stats
           GROUP BY 1,2,3 HAVING c > 1 LIMIT 5"""
    ).fetchall()
    assert not rows, f"duplicate prospect player-team-season rows {rows}"


def test_percentile_like_columns_bounded_when_present(wh):
    cols = {
        r[0]
        for r in wh.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name='silver_prospect_stats'"
        ).fetchall()
    }
    pct_cols = sorted(c for c in cols if "PCT" in c.upper() and c.upper() != "TS_PCT")
    for col in pct_cols:
        vals = wh.execute(
            f'SELECT "{col}" FROM silver_prospect_stats WHERE "{col}" IS NOT NULL LIMIT 5000'
        ).fetchall()
        nums = [v[0] for v in vals if isinstance(v[0], (int, float))]
        if not nums:
            continue
        if all(0.0 <= v <= 1.5 for v in nums):
            continue
        pct_like = [v for v in nums if 0.0 <= v <= 100.0]
        assert len(pct_like) / len(nums) > 0.99, (
            f"{col}: values far outside any percentile scale, sample {nums[:5]}"
        )
