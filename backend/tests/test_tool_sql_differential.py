import pytest
import shared.tools.league.draft_contracts as dc
import shared.tools.league.leaders as ld


@pytest.fixture()
def con():
    from shared.tools.league._helpers import _pkg
    conn = _pkg().store.connect(read_only=True)
    yield conn
    conn.close()


def _tool_rows(result):
    assert result.get("ok"), result.get("error")
    return result["rows"]


def test_young_player_usage_matches_direct_sql(con):
    season_rows = con.execute(
        "SELECT DISTINCT _season FROM silver_advanced ORDER BY 1 DESC LIMIT 2"
    ).fetchall()
    assert season_rows, "silver_advanced populated"
    season = season_rows[0][0]
    result = ld.get_young_player_usage.func(max_age=22, min_minutes=1000, season=season) if hasattr(ld.get_young_player_usage, "func") else None
    if result is None:
        pytest.skip("tool wrapper shape — resolve invocation form")
    rows = _tool_rows(result)
    expected = con.execute(
        "SELECT PLAYER_NAME, TEAM_ABBREVIATION, AGE, GP, MIN, USG_PCT "
        "FROM silver_advanced WHERE _season = ? AND AGE <= 22 "
        "AND GP * MIN >= 1000 ORDER BY USG_PCT DESC",
        [season]).fetchall()
    assert len(rows) == len(expected), (
        f"row count mismatch: tool {len(rows)} vs sql {len(expected)}")
    for got, want in zip(rows, expected):
        assert got["PLAYER"] == want[0]
        assert got["TEAM"] == want[1]
        assert got["MINUTES"] == round(want[3] * want[4])
        assert got["USG_PCT"] == pytest.approx(round(float(want[5]) * 100, 1), abs=0.05)


def test_combine_first25_rows_match_table(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_combine ORDER BY 1 DESC LIMIT 1").fetchall()]
    assert seasons, "silver_combine populated"
    season = seasons[0]
    from shared.tools.league.draft_contracts import get_combine
    result = get_combine.invoke({"season": season})
    rows = _tool_rows(result)
    assert len(rows) <= 25
    expected = con.execute(
        "SELECT PLAYER_NAME, HEIGHT_WO_SHOES, WINGSPAN FROM silver_combine "
        "WHERE _season = ? LIMIT 25", [season]).fetchall()
    tool_names = [r.get("PLAYER_NAME") for r in rows]
    sql_names = [r[0] for r in expected]
    assert tool_names == sql_names, (
        f"combine rows diverge from silver_combine slice: "
        f"{[a for a, b in zip(tool_names, sql_names) if a != b][:3]}")
    for got, want in zip(rows, expected):
        if want[1] is not None and got.get("HEIGHT_WO_SHOES") is not None:
            assert float(got["HEIGHT_WO_SHOES"]) == pytest.approx(float(want[1]), abs=0.01)
        if want[2] is not None and got.get("WINGSPAN") is not None:
            assert float(got["WINGSPAN"]) == pytest.approx(float(want[2]), abs=0.01)


def test_standings_records_match_table(con):
    from shared.tools.league.standings import get_standings
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_standings ORDER BY 1 DESC LIMIT 2").fetchall()]
    assert seasons, "silver_standings populated"
    for season in seasons:
        result = get_standings.invoke({"season": season})
        rows = _tool_rows(result)
        sql = {(r[0] + " " + r[6]): r for r in con.execute(
            "SELECT TeamCity, WINS, LOSSES, WinPCT, PointsPG, OppPointsPG, TeamName "
            "FROM silver_standings WHERE _season = ?", [season]).fetchall()}
        assert len(rows) == len(sql), f"{season}: tool {len(rows)} rows vs sql {len(sql)}"
        matched = 0
        for row in rows:
            team = row.get("team") or row.get("TeamCity") or row.get("team_city")
            if team in sql:
                matched += 1
                want = sql[team]
                assert int(row["WINS"]) == int(want[1]), f"{season} {team} wins {row['WINS']} vs {want[1]}"
                assert int(row["LOSSES"]) == int(want[2]), f"{season} {team} losses"
        assert matched == len(sql), f"{season}: only {matched}/{len(sql)} teams matched"


def test_leaders_totals_boards_match_tables(con):
    from shared.tools.league.leaders import get_leaders
    season_rows = con.execute(
        "SELECT DISTINCT _season FROM silver_leaders_pts ORDER BY 1 DESC LIMIT 1").fetchall()
    assert season_rows, "silver_leaders_pts populated"
    season = season_rows[0][0]
    col_idx = {"PTS": 24, "REB": 24, "AST": 24}
    for cat in ("PTS", "REB", "AST"):
        table = f"silver_leaders_{cat.lower()}"
        present = con.execute(
            "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ?",
            [table]).fetchone()[0]
        if not present:
            continue
        result = get_leaders.invoke({"stat_category": cat, "season": season})
        rows = _tool_rows(result)
        cols = [c[0] for c in con.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = ?",
            [table]).fetchall()]
        stat_col = cat if cat in cols else "PTS"
        sql = con.execute(
            f"SELECT PLAYER, \"{stat_col}\" FROM {table} WHERE _season = ? "
            f"ORDER BY \"{stat_col}\" DESC LIMIT 10", [season]).fetchall()
        tool_top = [(r.get("PLAYER"), r.get(cat)) for r in rows[:10]]
        sql_top = [(r[0], r[1]) for r in sql]
        assert [n for n, _ in tool_top] == [n for n, _ in sql_top], (
            f"{cat} {season} top-10 order diverges: "
            f"tool {[n for n,_ in tool_top][:4]} vs sql {[n for n,_ in sql_top][:4]}")
        for (tn, tv), (sn, sv) in zip(tool_top, sql_top):
            assert float(tv) == pytest.approx(float(sv), abs=0.5), f"{cat} {tn}: tool {tv} vs sql {sv}"


def test_leaders_completed_season_totals_match_gamelog_sums(con):
    from shared.tools.league.leaders import get_leaders
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_boxscores ORDER BY 1 DESC LIMIT 3").fetchall()]
    completed = [s for s in seasons if s < "2026"]
    if not completed:
        pytest.skip("no completed season in boxscores")
    season = completed[0]
    result = get_leaders.invoke({"stat_category": "PTS", "season": season})
    rows = _tool_rows(result)
    box_count = con.execute(
        "SELECT COUNT(DISTINCT GAME_ID) FROM silver_boxscores "
        "WHERE _season = ? AND GAME_ID LIKE '002%'", [season]).fetchone()[0]
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    log_count = 0
    if "silver_player_gamelogs" in tables:
        log_count = con.execute(
            "SELECT COUNT(DISTINCT Game_ID) FROM silver_player_gamelogs "
            "WHERE _season = ? AND Game_ID LIKE '002%'", [season]).fetchone()[0]
    if log_count > box_count:
        sql = con.execute(
            "SELECT s.PLAYER nm, SUM(g.PTS) tp FROM silver_player_gamelogs g "
            "JOIN silver_player_season s ON s.PLAYER_ID = g.Player_ID AND s._season = g._season "
            "WHERE g._season = ? AND g.Game_ID LIKE '002%' "
            "GROUP BY nm ORDER BY tp DESC LIMIT 10", [season]).fetchall()
    else:
        sql = con.execute(
            "SELECT firstName||' '||familyName nm, SUM(points) tp FROM silver_boxscores "
            "WHERE _season = ? AND GAME_ID LIKE '002%' "
            "GROUP BY nm ORDER BY tp DESC LIMIT 10", [season]).fetchall()
    tool_top = [(r.get("PLAYER"), r.get("PTS")) for r in rows[:10]]
    sql_top = [(r[0], r[1]) for r in sql]
    assert [n for n, _ in tool_top] == [n for n, _ in sql_top], (
        f"{season} PTS top-10 diverges from regular-season game-log sums: "
        f"tool {[n for n, _ in tool_top][:4]} vs sql {[n for n, _ in sql_top][:4]}")
    for (tn, tv), (sn, sv) in zip(tool_top, sql_top):
        assert float(tv) == pytest.approx(float(sv), abs=1.0), f"{tn}: tool {tv} vs sql {sv}"
    playoff_seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_boxscores "
        "WHERE GAME_ID LIKE '004%' ORDER BY 1 DESC").fetchall()]
    if playoff_seasons and sql_top:
        pseason = playoff_seasons[0]
        presult = get_leaders.invoke({"stat_category": "PTS", "season": pseason})
        prows = _tool_rows(presult)
        if prows:
            playoff_inflated = con.execute(
                "SELECT firstName||' '||familyName nm, SUM(points) tp FROM silver_boxscores "
                "WHERE _season = ? GROUP BY nm ORDER BY tp DESC LIMIT 1", [pseason]).fetchone()
            if playoff_inflated:
                assert float(prows[0].get("PTS")) < float(playoff_inflated[1]) or playoff_inflated[0] != prows[0].get("PLAYER"), (
                    f"{pseason}: tool total matches the playoff-INCLUSIVE sum — the playoff-mix bug is back")


def test_completed_seasons_have_full_regular_season_coverage(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_boxscores ORDER BY 1").fetchall()]
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    has_logs = "silver_player_gamelogs" in tables
    checked = []
    for season in seasons:
        if season >= "2026-27" or season < "2021-22":
            continue
        box = con.execute(
            "SELECT COUNT(DISTINCT GAME_ID) FROM silver_boxscores "
            "WHERE _season = ? AND GAME_ID LIKE '002%'", [season]).fetchone()[0]
        logs = 0
        if has_logs:
            logs = con.execute(
                "SELECT COUNT(DISTINCT Game_ID) FROM silver_player_gamelogs "
                "WHERE _season = ? AND Game_ID LIKE '002%'", [season]).fetchone()[0]
        checked.append((season, box, logs))
        assert max(box, logs) >= 1200, (
            f"{season}: completed season has only max({box} boxscores, {logs} gamelogs) "
            "distinct regular-season games — leaders totals would be partial-window sums; "
            "backfill the full season before publishing it as completed")
    assert checked, "no completed seasons found in boxscores"


def test_lineup_leaders_matches_measure_joined_table(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_lineups WHERE MEASURE = 'advanced' "
        "ORDER BY 1 DESC LIMIT 1").fetchall()]
    if not seasons:
        pytest.skip("no MEASURE-labeled lineup rows")
    season = seasons[0]
    from shared.tools.league.leaderboards import get_lineup_leaders
    result = get_lineup_leaders.invoke({"min_minutes": 100, "limit": 10, "season": season})
    rows = _tool_rows(result)
    sql = con.execute(
        "SELECT b.TEAM_ABBREVIATION, b.GROUP_NAME, a.NET_RATING "
        "FROM silver_lineups b "
        "JOIN silver_lineups a ON a.GROUP_ID = b.GROUP_ID AND a._season = b._season "
        "AND a.MEASURE = 'advanced' "
        "WHERE b._season = ? AND b.MEASURE = 'base' AND b.MIN >= 100 "
        "ORDER BY a.NET_RATING DESC NULLS LAST LIMIT 10", [season]).fetchall()
    tool_top = [(r.get("TEAM_ABBREVIATION"), r.get("GROUP_NAME")) for r in rows[:10]]
    sql_top = [(r[0], r[1]) for r in sql]
    assert tool_top[:2] == sql_top[:2], (
        f"{season} lineup leaders diverge on distinct-rated top rows: tool {tool_top[:3]} vs sql {sql_top[:3]}")
    assert sorted(tool_top[:10]) == sorted(sql_top[:10]) or len(set(tool_top[:10]) - set(sql_top[:10])) <= 1, (
        f"{season} lineup leader sets diverge beyond tie-ordering: "
        f"tool-only {sorted(set(tool_top[:10]) - set(sql_top[:10]))[:2]}")
    sql_by_key = {(r[0], r[1]): float(r[2]) for r in sql}
    for row in rows[:10]:
        key = (row.get("TEAM_ABBREVIATION"), row.get("GROUP_NAME"))
        if key in sql_by_key:
            assert float(row.get("NET_RATING")) == pytest.approx(sql_by_key[key], abs=0.05), (
                f"{key}: tool net rating {row.get('NET_RATING')} vs sql {sql_by_key[key]}")


def test_shot_zone_corner3_matches_coordinate_math(con):
    from shared.tools.shots.leaders import get_shot_zone_leaders
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_hist_shots ORDER BY 1 DESC LIMIT 2").fetchall()]
    if not seasons:
        pytest.skip("no shot rows")
    season = seasons[-1]
    result = get_shot_zone_leaders.invoke(
        {"zone": "corner_3", "season": season, "min_attempts": 40, "limit": 10})
    rows = _tool_rows(result)
    sql = con.execute(
        "SELECT player_name, COUNT(*) att, "
        "COUNT(*) FILTER (shot_result = 'Made') makes "
        "FROM silver_hist_shots "
        "WHERE _season = ? AND shot_value = 3 AND ABS(x_legacy) >= 220 AND y_legacy <= 92.5 "
        "AND (season_type_id = 2 OR SUBSTR(game_id, 1, 3) = '002') "
        "GROUP BY person_id, player_name HAVING COUNT(*) >= 40 "
        "ORDER BY att DESC LIMIT 3", [season]).fetchall()
    for row, (name, att, makes) in zip(rows[:3], sql):
        assert row.get("player") == name, f"corner_3 leader mismatch: tool {row.get('player')} vs sql {name}"
        assert int(row.get("att")) == int(att), f"{name}: att tool {row.get('att')} vs sql {att}"
        assert int(row.get("makes")) == int(makes), f"{name}: makes tool {row.get('makes')} vs sql {makes}"


def test_clutch_table_path_matches_silver_clutch(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_clutch ORDER BY 1 DESC LIMIT 1").fetchall()]
    if not seasons:
        pytest.skip("no clutch rows")
    season = seasons[0]
    from shared.tools.league.clutch import get_clutch
    result = get_clutch.invoke({"scope": "player", "season": season})
    rows = _tool_rows(result)
    sql = con.execute(
        "SELECT PLAYER_NAME, PTS, GP, W, L FROM silver_clutch "
        "WHERE _season = ? AND GROUP_SET = 'Players' ORDER BY PTS DESC LIMIT 5",
        [season]).fetchall()
    for row, (name, pts, gp, w, l) in zip(rows[:5], sql):
        assert row.get("PLAYER_NAME") == name, f"clutch leader mismatch: tool {row.get('PLAYER_NAME')} vs sql {name}"
        assert int(row.get("PTS")) == int(pts), f"{name}: PTS tool {row.get('PTS')} vs sql {pts}"
        assert int(row.get("GP")) == int(gp)


def test_draft_capital_first_round_matches_future_picks(con):
    from shared.tools.league.draft_capital import get_draft_capital
    result = get_draft_capital.invoke({"team": "OKC"})
    rows = result.get("rows") or []
    firsts = [r for r in rows if int(r.get("round") or 0) == 1]
    sql = con.execute(
        "SELECT DRAFT_YEAR, ORIG_TEAM, HELD_BY, PROTECTION FROM silver_future_picks "
        "WHERE ROUND = 1 AND UPPER(HELD_BY) LIKE '%OKC%' ORDER BY DRAFT_YEAR").fetchall()
    sql_keys = {(int(r[0]), str(r[1])) for r in sql}
    tool_keys = {(int(r.get("draft_year")), str(r.get("orig_team")))
                 for r in firsts if "OKC" in str(r.get("held_by") or "")}
    assert tool_keys == sql_keys, (
        f"draft-capital first-round ownership diverges: tool-only {sorted(tool_keys - sql_keys)[:3]} "
        f"sql-only {sorted(sql_keys - tool_keys)[:3]}")


def test_leaders_rate_boards_match_tables(con):
    from shared.tools.league.leaders import get_leaders
    current = con.execute(
        "SELECT DISTINCT _season FROM silver_leaders_fg_pct ORDER BY 1 DESC LIMIT 1").fetchone()
    if not current:
        pytest.skip("no rate-board rows")
    season = current[0]
    for cat, table, valcol in (("FG_PCT", "silver_leaders_fg_pct", "FG_PCT"),
                               ("FT_PCT", "silver_leaders_ft_pct", "FT_PCT")):
        result = get_leaders.invoke({"stat_category": cat, "season": season})
        rows = _tool_rows(result)
        if not rows:
            continue
        sql = con.execute(
            f"SELECT PLAYER, {valcol} FROM {table} WHERE _season = ? "
            f"ORDER BY RANK LIMIT 5", [season]).fetchall()
        if not sql:
            continue
        tool_val = rows[0].get(cat) or rows[0].get(valcol)
        sql_top = sql[0]
        assert rows[0].get("PLAYER") == sql_top[0] or rows[0].get("PLAYER_NAME") == sql_top[0], (
            f"{cat} leader mismatch: tool {rows[0].get('PLAYER')} vs sql {sql_top[0]}")
        if tool_val is not None:
            assert float(tool_val) == pytest.approx(float(sql_top[1]), abs=0.005)


def _col_exists(con, table, col):
    return bool(con.execute(
        "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = ? AND column_name = ?",
        [table, col]).fetchone()[0])


def test_on_off_matches_entity_rows(con):
    from shared.tools.player.on_off_wowy import get_on_off
    ent = con.execute(
        "SELECT DISTINCT _entity, _season FROM silver_on_off ORDER BY 2 DESC, 1 LIMIT 1").fetchone()
    if not ent:
        pytest.skip("no on_off rows")
    pid = ent[0].split(":")[-1]
    team = None
    if "silver_advanced" in {r[0] for r in con.execute("SHOW TABLES").fetchall()}:
        team = con.execute(
            "SELECT TEAM_ID FROM silver_advanced WHERE PLAYER_ID = ? AND _season = ? AND TEAM_COUNT = 1 LIMIT 1",
            [int(pid), ent[1]]).fetchone()
    if not team:
        pytest.skip("sampled on_off entity has no single-team season row — cross-team entities are not comparable per-team")
    result = get_on_off.invoke({"player_id": int(pid), "team_id": int(team[0]), "season": ent[1]})
    rows = result.get("rows") or []
    if not rows:
        pytest.skip("tool returned no rows for sampled player/team")
    meta = result.get("meta") or {}
    if meta.get("cached") is not True:
        pytest.skip("tool served live-refreshed rows — the TTL refresh legitimately diverges from the seeded static table")
    sql = {r[0]: (r[1], r[2], r[3]) for r in con.execute(
        "SELECT Stat, \"On\", \"Off\", \"On-Off\" FROM silver_on_off WHERE _entity = ? AND _season = ?",
        [ent[0], ent[1]]).fetchall()}
    mism = []
    for row in rows:
        stat = row.get("Stat")
        if stat in sql:
            want = sql[stat]
            got = (str(row.get("On")), str(row.get("Off")), str(row.get("On-Off")))
            if got != tuple(str(v) for v in want):
                mism.append((stat, got, want))
    assert not mism, f"on_off rows diverge from entity rows: {mism[:3]}"


def test_cap_table_payroll_matches_salary_sums(con):
    from shared.tools.league.cba_cap import (
        _season_record_team, get_cap_table, payroll_evidence_season,
        salary_row_cap_status)
    from shared.tools.league.cba_two_way import (
        two_way_state_for_record, two_way_states_for_records)
    from shared.tools.league._helpers import _warehouse_tables
    from shared.contracts import canonical_team_abbr, is_dead_money_row, normalize_name
    result = get_cap_table.invoke({})
    rows = result.get("rows") or []
    if not rows:
        pytest.skip(f"cap table unavailable: {result.get('error')}")
    season = (result.get("meta") or {}).get("season") or "2026-27"
    salcol = "SALARY_" + season.replace("-", "_")
    if not _col_exists(con, "silver_salaries", salcol):
        pytest.skip(f"no salary column {salcol}")
    cur = con.execute("SELECT * FROM silver_salaries")
    names = [d[0] for d in cur.description]
    records = [dict(zip(names, row)) for row in cur.fetchall()]
    if records and "_season" in names:
        latest = max(str(row.get("_season") or "") for row in records)
        records = [row for row in records
                   if str(row.get("_season") or "") == latest]
    agg: dict[str, dict[str, float]] = {}
    for row in records:
        team_agg = agg.setdefault(row.get("TEAM"), {"roster": 0.0, "dead_money": 0.0})
        kind = str(row.get("ROW_KIND") or "roster")
        if kind in team_agg and row.get(salcol) is not None:
            team_agg[kind] += float(row.get(salcol))
    tables = _warehouse_tables(con)
    evidence_season = payroll_evidence_season(records, salcol, season)
    states = two_way_states_for_records(con, evidence_season, tables, records)
    team_cache: dict[str, str] = {}
    corrections: dict[str, list[float]] = {}

    def _correct(team, roster=0.0, dead=0.0):
        entry = corrections.setdefault(team, [0.0, 0.0])
        entry[0] += roster
        entry[1] += dead

    def _int_or_none(value):
        try:
            return int(value) if value is not None else None
        except (TypeError, ValueError):
            return None

    explicit_dead_ids: dict[str, list[tuple]] = {}
    for row in records:
        if not is_dead_money_row(row):
            continue
        team = canonical_team_abbr(row.get("TEAM"))
        explicit_dead_ids.setdefault(team, []).append(
            (_int_or_none(row.get("PLAYER_ID")),
             normalize_name(str(row.get("PLAYER_NAME") or ""))))

    def _same_dead_identity(pid_a, name_a, pid_b, name_b):
        if pid_a is not None and pid_b is not None:
            return pid_a == pid_b
        return bool(name_a and name_a == name_b)

    seen_inferred: set[tuple] = set()
    for row in records:
        if str(row.get("ROW_KIND") or "roster") != "roster":
            continue
        salary = row.get(salcol)
        row_team = canonical_team_abbr(row.get("TEAM"))
        name = str(row.get("PLAYER_NAME") or "")
        state = two_way_state_for_record(states, name, row.get("PLAYER_ID"))
        status = salary_row_cap_status(row, state, row_team, evidence_season)
        if salary is not None:
            if not status["counts_as_standard"]:
                _correct(row_team, roster=-float(salary))
            else:
                record_team = canonical_team_abbr(
                    _season_record_team(row, con, season, tables, team_cache))
                if record_team != row_team:
                    _correct(row_team, roster=-float(salary))
                    _correct(record_team, roster=float(salary))
        entry = status.get("dead_entry")
        if entry is None or entry.get("salary") is None:
            continue
        dead_team = canonical_team_abbr(entry.get("team") or row_team)
        try:
            dead_amount_key = int(entry.get("salary") or 0)
        except (TypeError, ValueError):
            dead_amount_key = 0
        key = (str(entry.get("player") or "").lower(), dead_team, dead_amount_key)
        if key in seen_inferred:
            continue
        entry_pid = _int_or_none(row.get("PLAYER_ID"))
        entry_name = normalize_name(str(entry.get("player") or ""))
        suppressed = any(
            _same_dead_identity(entry_pid, entry_name, ex_pid, ex_name)
            for ex_pid, ex_name in explicit_dead_ids.get(dead_team, []))
        if suppressed:
            continue
        seen_inferred.add(key)
        _correct(dead_team, dead=float(entry["salary"]))
    strict = 0
    internal = 0
    for row in rows:
        team = row.get("team")
        if team not in agg or agg[team]["roster"] <= 0:
            continue
        want = agg[team]
        corr = corrections.get(canonical_team_abbr(team), [0.0, 0.0])
        want_roster = want["roster"] + corr[0]
        want_dead = want["dead_money"] + corr[1]
        assert float(row.get("payroll")) == pytest.approx(
            float(row.get("roster_payroll")) + float(row.get("dead_money")), abs=1.0), (
            f"{team}: payroll {row.get('payroll')} != roster+dead internally")
        internal += 1
        assert float(row.get("roster_payroll")) == pytest.approx(want_roster, abs=1.0), (
            f"{team}: roster_payroll tool {row.get('roster_payroll')} vs sql {want_roster}")
        assert float(row.get("dead_money")) == pytest.approx(want_dead, abs=1.0), (
            f"{team}: dead_money tool {row.get('dead_money')} vs sql {want_dead}")
        strict += 1
    assert internal >= 25, (
        f"internal payroll decomposition cross-checked for only {internal} teams — "
        f"warehouse salary aggregation is missing teams")
    if strict == 0:
        pytest.skip(
            "no team with salary rows available for the external cross-check — "
            "warehouse salary aggregation is empty; nothing comparable to assert")


def _independent_clutch_pts(con, season):
    rows = con.execute(
        "SELECT game_id, action_number, clock, period, person_id, player_name,"
        " score_home, score_away, action_type, description, shot_value"
        " FROM silver_hist_pbp WHERE _season = ? AND period >= 4"
        " AND substr(game_id, 1, 3) = '002'"
        " ORDER BY game_id, rowid", [season]).fetchall()

    def clock_left(c):
        t = str(c or "")
        if not t.startswith("PT") or not t.endswith("S"):
            return None
        try:
            m = t.index("M")
            return int(t[2:m]) * 60.0 + float(t[m + 1:-1])
        except Exception:
            return None

    pts, names = {}, {}
    cur, fill = None, None
    for r in rows:
        gid = r[0]
        if gid != cur:
            cur, fill = gid, None
        sh, sa = r[6], r[7]
        score = None
        try:
            if sh is not None and sa is not None:
                score = (int(sh), int(sa))
        except Exception:
            pass
        left = clock_left(r[2])
        if fill is not None and left is not None:
            if left <= 300 and abs(fill[0] - fill[1]) <= 5:
                act, desc = str(r[8] or ""), str(r[9] or "")
                val = 0
                if act == "Made Shot":
                    try:
                        val = int(r[10] or 0)
                    except Exception:
                        val = 0
                elif act == "Free Throw" and not desc.startswith("MISS"):
                    val = 1
                if val:
                    pid = r[4]
                    pts[pid] = pts.get(pid, 0) + val
                    names[pid] = r[5]
        if score is not None:
            fill = score
    return pts, names


def test_clutch_pbp_derivation_matches_independent_count(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_hist_pbp WHERE _season <= '2024-25' ORDER BY 1 DESC LIMIT 1").fetchall()]
    if not seasons:
        pytest.skip("no pbp rows")
    season = seasons[0]
    pts, names = _independent_clutch_pts(con, season)
    if not pts:
        pytest.skip("no clutch events derivable")
    top = sorted(pts.items(), key=lambda kv: -kv[1])[:3]
    from shared.tools.league.clutch import get_clutch
    result = get_clutch.invoke({"scope": "player", "season": season})
    rows = _tool_rows(result)
    tool_by_name = {r.get("PLAYER_NAME"): r for r in rows}
    for pid, want_pts in top:
        last = str(names[pid] or "")
        match = next((r for n, r in tool_by_name.items() if n and n.endswith(last)), None)
        assert match is not None, f"independent clutch leader {last} missing from tool output"
        assert int(match.get("PTS")) == int(want_pts), (
            f"{last}: tool clutch PTS {match.get('PTS')} vs independent derivation {want_pts}")
