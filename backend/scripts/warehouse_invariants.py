import os
import re
import shutil
import time
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent


FRESHNESS_ALLOWLIST = {
    "silver_bbref_awards",
    "silver_raptor_player",
    "silver_raptor_team",
    "silver_combine",
    "silver_draft_boards",
    "silver_prospect_stats",
    "silver_news",
    "silver_cap_history",
    "silver_hist_salaries",
    "silver_bbref_gamelogs_2024_25",
    "silver_rookie_extensions",
    "silver_playoff_inactive",
    "silver_player_dimension",
}


CURRENT_SEASON_TABLES = {
    "silver_boxscores",
    "silver_shots",
    "silver_scoreboard",
    "silver_leaders_pts",
    "silver_standings",
    "silver_team_ratings",
    "silver_player_gamelogs",
    "silver_on_off",
    "silver_lineups",
    "silver_injuries",
    "silver_transactions",
}

COMPLETED_SEASON_TABLES = {
    "silver_hist_player_seasons",
    "silver_hist_lineups",
    "silver_hist_team_seasons",
    "silver_impact",
    "silver_playoff_gamelogs",
    "silver_hist_standings",
}


UPSTREAM_BLOCKED_WARN = {
    "silver_hist_pbp",
    "silver_hist_possessions",
    "silver_rapm",
    "silver_rapm_prior",
    "silver_stints",
    "silver_four_factors",
    "silver_wowy",
    "silver_hist_lineups",
}


def check_currency(warehouse: Path, season: str, completed: str) -> tuple[bool, list[str]]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems = []
        for table in sorted(CURRENT_SEASON_TABLES):
            if table not in present:
                problems.append(f"{table}: missing entirely, "
                                f"expected current season {season}")
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f"WHERE _season = '{season}'").fetchone()[0]
            if not n:
                problems.append(f"{table}: no rows for current "
                                f"season {season}")
        for table in sorted(COMPLETED_SEASON_TABLES):
            if table not in present:
                problems.append(f"{table}: missing entirely, "
                                f"expected completed season {completed}")
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f"WHERE _season = '{completed}'").fetchone()[0]
            if not n:
                problems.append(f"{table}: no rows for completed "
                                f"season {completed}")
        hard = [p for p in problems
                if p.split(":")[0] not in UPSTREAM_BLOCKED_WARN]
        for p in problems:
            if p.split(":")[0] in UPSTREAM_BLOCKED_WARN:
                print(f"  currency warn: {p}")
        return hard, problems
    finally:
        con.close()


UNIQUENESS_KEYS = {
    "silver_boxscores": "(GAME_ID, PLAYER_ID)",
    "silver_boxscores_ext": "(GAME_ID, PLAYER_ID)",
    "silver_shots": "(GAME_ID, GAME_EVENT_ID)",
    "silver_team_games": "(Team_ID, Game_ID)",
    "silver_combine": "(PLAYER_NAME, _season)",
    "silver_hist_salaries": "(_entity, PLAYER_ID, PLAYER_NAME, SEASON_YEAR, SEASON, TEAM_NAME, TEAM_ABBREVIATION, SALARY)",
    "silver_hist_shots": "(_entity, game_id, period, clock, person_id, action_type, sub_type, shot_result, x_legacy, y_legacy)",
    "silver_zone_splits": "(_entity, PLAYER_ID, ZONE, FGA, FGM, FGA_PCT, FG_PCT, _season)",
    "silver_injury_entries": "(PERSON_ID, REPORT_DATE, INJURY)",
    "silver_on_off": "(_entity, _season, Stat, \"On\", \"Off\", \"On-Off\")",
    "silver_player_season": "(PLAYER_ID, _season)",
    "silver_player_impact": "(player_id, _season)",
    "silver_hist_player_seasons": "(player_id, _season)",
}

DENSITY_TABLES = {
    "silver_shots": "GAME_ID",
    "silver_hist_shots": "game_id",
    "silver_boxscores": "GAME_ID",
}
DENSITY_MIN_RATIO = 0.5
DENSITY_MIN_GAMES = 20

UNIQUENESS_PREFER_NONEMPTY = {
    "silver_boxscores_ext": "MINUTES",
}

PROVENANCE_COLUMNS = ("_season", "_source", "_fetched_at", "_entity")

GAME_IDENTITY_CONTRACTS = {
    "silver_boxscores": ("GAME_ID", True),
    "silver_boxscores_ext": ("GAME_ID", True),
    "silver_team_games": ("Game_ID", True),
    "silver_player_gamelogs": ("Game_ID", False),
    "silver_shots": ("GAME_ID", True),
    "silver_hist_shots": ("game_id", True),
    "silver_hist_gamelogs": ("game_id", True),
    "silver_hist_possessions": ("game_id", True),
    "silver_stints": ("game_id", True),
    "silver_playoffs": ("GAME_ID", True),
    "silver_playoff_gamelogs": ("Game_ID", True),
    "silver_scoreboard": ("GAME_ID", True),
}

REQUIRED_COLUMNS = {
    "silver_stints": ["poss_home", "poss_away"],
    "silver_player_season": ["PLAYER_ID", "PLAYER", "TEAM", "GP"],
    "silver_hist_player_seasons": ["player_id", "player_name", "team_abbreviation", "gp"],
    "silver_boxscores": ["GAME_ID", "PLAYER_ID"],
    "silver_salaries": ["PLAYER_NAME", "TEAM"],
    "silver_standings": ["TeamID", "WINS", "LOSSES"],
    "silver_team_games": ["Team_ID", "Game_ID", "MATCHUP", "PTS"],
}
REQUIRED_COLUMNS_SEASON_FLOOR = {
    "silver_stints": "2022-23",
}

GP_BOUNDS = {
    "silver_team_games": ("Team_ID", 110),
}

COVERAGE_PAIRS = [
    ("silver_boxscores", "GAME_ID", "silver_team_games", "Game_ID"),
]
COVERAGE_MIN_RATIO = 0.9

SEASON_DERIVATION_PARITY = {
    "silver_stints": "silver_hist_possessions",
    "silver_wowy_derived": "silver_stints",
    "silver_on_off_derived": "silver_on_off",
    "silver_four_factors": "silver_boxscores",
}

SEASON_FORMAT_TABLES = [
    "silver_boxscores", "silver_team_games", "silver_stints", "silver_shots",
    "silver_hist_shots", "silver_hist_possessions", "silver_hist_gamelogs",
    "silver_player_gamelogs", "silver_cap_history", "silver_games_missed",
    "silver_hist_salaries",
]
SEASON_FORMAT_EXEMPTIONS = {
    "silver_combine": ("^[0-9]{4}$", "class year"),
    "silver_draft_boards": ("^[0-9]{4}$", "class year"),
    "silver_prospect_stats": ("^[0-9]{4}$", "class year"),
    "silver_news": ("^news$", "non-seasonal feed"),
}
SEASON_SPAN_EXPECTATIONS = {
    "silver_four_factors_team": ("2023-24", "2026-27"),
    "silver_hist_draft": ("1996-97", "2026-27"),
    "silver_hist_gamelogs": ("1996-97", "2026-27"),
    "silver_hist_hustle": ("2015-16", "2025-26"),
    "silver_hist_lineups": ("2009-10", "2025-26"),
    "silver_hist_pbp": ("2021-22", "2025-26"),
    "silver_hist_player_seasons": ("1996-97", "2025-26"),
    "silver_hist_possessions": ("2009-10", "2025-26"),
    "silver_hist_shots": ("2009-10", "2026-27"),
    "silver_hist_standings": ("2009-10", "2025-26"),
    "silver_schedule": ("2024-25", "2026-27"),
    "silver_hist_team_seasons": ("1996-97", "2025-26"),
    "silver_impact": ("2021-22", "2025-26"),
    "silver_leaders_ast": ("2024-25", "2026-27"),
    "silver_leaders_blk": ("2024-25", "2026-27"),
    "silver_leaders_dreb": ("2025-26", "2026-27"),
    "silver_leaders_fg_pct": ("2024-25", "2026-27"),
    "silver_leaders_ft_pct": ("2026-27", "2026-27"),
    "silver_leaders_fta": ("2026-27", "2026-27"),
    "silver_leaders_pts": ("2019-20", "2026-27"),
    "silver_leaders_reb": ("2024-25", "2026-27"),
    "silver_leaders_stl": ("2024-25", "2026-27"),
    "silver_lineups": ("2015-16", "2026-27"),
    "silver_on_off": ("2024-25", "2026-27"),
    "silver_on_off_derived": ("2024-25", "2026-27"),
    "silver_player_impact": ("2015-16", "2026-27"),
    "silver_player_gamelogs": ("2024-25", "2026-27"),
    "silver_playoff_gamelogs": ("2010-11", "2025-26"),
    "silver_preseason_projections": ("2022-23", "2026-27"),
    "silver_rapm_prior": ("2021-22", "2025-26"),
    "silver_rosters": ("2023-24", "2026-27"),
    "silver_standings": ("2023-24", "2026-27"),
    "silver_stints": ("2009-10", "2025-26"),
    "silver_team_games": ("2023-24", "2026-27"),
    "silver_team_ratings": ("2015-16", "2026-27"),
    "silver_tracking_pt_defend": ("2013-14", "2026-27"),
    "silver_tracking_pt_shot": ("2013-14", "2026-27"),
    "silver_tracking_pt_stats": ("2013-14", "2026-27"),
    "silver_transactions": ("2014-15", "2026-27"),
    "silver_wowy_derived": ("2009-10", "2025-26"),
}
SEASON_RANGE_LABEL_TABLES = {"silver_games_missed", "silver_hist_salaries"}
MINUTES_CONSERVATION_TOLERANCE_MIN = 0.5
MINUTES_CONSERVATION_VIOLATION_RATE = 0.005
SHOTS_BOXSCORE_MISMATCH_RATE = 0.005
TEAM_GAMES_COMPLETE_MIN = 60
TEAM_GAMES_THIN_SLACK = 5
CONTRACT_PAYROLL_MIN_CAP_RATIO = 0.5
CONTRACT_PAYROLL_MAX_CAP_RATIO = 1.6
CONTRACT_PAYROLL_ROOM_TOLERANCE = 0.10
POSS_SUM_MIN = 50.0
POSS_SUM_MAX = 160.0
SHOTS_DUPE_LEGACY_CEILING = 100

INVARIANT_WARN_ONLY: list[tuple[str, str]] = [
    ("silver_lineups", "NULL _source"),
    ("silver_cap_players", "minor cross-source payroll divergence"),
]


def dedupe_unique_tables(warehouse: Path) -> dict[str, int]:
    import duckdb
    con = duckdb.connect(str(warehouse))
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        removed: dict[str, int] = {}
        for table, key in sorted(UNIQUENESS_KEYS.items()):
            if table not in present:
                continue
            dupes = con.execute(
                f'SELECT COUNT(*) - COUNT(DISTINCT {key}) FROM "{table}"'
            ).fetchone()[0]
            if dupes:
                prefer = UNIQUENESS_PREFER_NONEMPTY.get(table)
                if prefer:
                    nonempty = (
                        f'"{prefer}" IS NOT NULL AND '
                        f"CAST(\"{prefer}\" AS VARCHAR) != ''")
                    con.execute(
                        f'DELETE FROM "{table}" WHERE rowid NOT IN ('
                        "SELECT rowid FROM (SELECT rowid, ROW_NUMBER() OVER ("
                        f"PARTITION BY {key[1:-1]} ORDER BY (CASE WHEN {nonempty} "
                        f'THEN 0 ELSE 1 END), rowid) rn FROM "{table}") ranked WHERE rn = 1)')
                else:
                    con.execute(
                        f'DELETE FROM "{table}" WHERE rowid NOT IN ('
                        f"SELECT MIN(rowid) FROM \"{table}\" GROUP BY {key[1:-1]})")
                removed[table] = dupes
        return removed
    finally:
        con.close()


def relabel_constant_seasons(warehouse: Path) -> dict[str, int]:
    import duckdb
    relabels = [
        ("silver_cap_history", "season_label", "league"),
        ("silver_games_missed", "SEASON", "1996-2025"),
        ("silver_hist_salaries", "SEASON", "1984-2021"),
    ]
    con = duckdb.connect(str(warehouse))
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        rewritten: dict[str, int] = {}
        for table, label_col, legacy in relabels:
            if table not in present:
                continue
            have = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if label_col not in have or "_season" not in have:
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE _season = ?',
                [legacy]).fetchone()[0]
            if n:
                con.execute(
                    f'UPDATE "{table}" SET _season = "{label_col}" '
                    "WHERE _season = ?", [legacy])
                rewritten[table] = n
        return rewritten
    finally:
        con.close()


def check_uniqueness(warehouse: Path) -> list[str]:
    import duckdb
    keys = UNIQUENESS_KEYS
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems = []
        for table, key in sorted(keys.items()):
            if table not in present:
                continue
            dupes = con.execute(
                f'SELECT COUNT(*) - COUNT(DISTINCT {key}) FROM "{table}"'
            ).fetchone()[0]
            if dupes:
                problems.append(
                    f"{table}: {dupes} duplicate rows on {key}")
        return problems
    finally:
        con.close()


def check_provenance_column_contract(warehouse: Path) -> list[str]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        tables = sorted(r[0] for r in con.execute("SHOW TABLES").fetchall()
                        if r[0].startswith("silver_"))
        problems: list[str] = []
        for table in tables:
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            missing = [c for c in PROVENANCE_COLUMNS if c not in cols]
            if missing:
                problems.append(
                    f"{table}: provenance columns missing: {', '.join(missing)} — "
                    "save_frame/write_unit annotate every silver row, so "
                    "an absent provenance column means an off-path write")
        return problems
    finally:
        con.close()


def check_game_identity_invariants(warehouse: Path) -> list[str]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems: list[str] = []
        for table, (id_col, enforce_canonical) in sorted(GAME_IDENTITY_CONTRACTS.items()):
            if table not in present:
                continue
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if id_col not in cols or "_season" not in cols:
                continue
            casted = f'CAST("{id_col}" AS VARCHAR)'
            canonical = (
                f"(length({casted}) = 10 AND {casted} ~ '^[0-9]+$' AND "
                f"substring({casted}, 1, 3) IN "
                "('001','002','003','004','005','006'))"
            )
            if enforce_canonical:
                bad = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" '
                    f"WHERE NOT COALESCE({canonical}, FALSE)"
                ).fetchone()[0]
                if bad:
                    examples = [r[0] for r in con.execute(
                        f'SELECT DISTINCT "{id_col}" FROM "{table}" '
                        f"WHERE NOT COALESCE({canonical}, FALSE) LIMIT 3"
                    ).fetchall()]
                    problems.append(
                        f"{table}: {bad} rows with non-canonical {id_col} — "
                        "game-key join vocabulary is the 10-digit nba_api id "
                        f"with prefix 001-006; examples: {examples}")
            season_tag = "(_season ~ '^[0-9]{4}-[0-9]{2}$')"
            season_digits = (
                "lpad(CAST((TRY_CAST(substring(CAST(_season AS VARCHAR), 1, 4) "
                "AS INTEGER) % 100) AS VARCHAR), 2, '0')"
            )
            mismatched = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE {canonical} AND {season_tag} '
                f"AND substring({casted}, 4, 2) != {season_digits}"
            ).fetchone()[0]
            if mismatched:
                examples = con.execute(
                    f'SELECT DISTINCT "{id_col}", _season FROM "{table}" '
                    f"WHERE {canonical} AND {season_tag} "
                    f"AND substring({casted}, 4, 2) != {season_digits} LIMIT 3"
                ).fetchall()
                problems.append(
                    f"{table}: {mismatched} rows whose {id_col} season digits "
                    "disagree with _season — season filters and game joins "
                    f"describe different seasons; examples: {examples}")
        return problems
    finally:
        con.close()


def declared_tables() -> list[str]:
    text = (SCRIPTS_DIR.parent / "shared" / "tools" / "league"
            / "sql_schema.py").read_text()
    m = re.search(r"_SQL_TABLES\s*=\s*\[(.*?)\]", text, re.S)
    if not m:
        raise RuntimeError("sql_schema.py carries no _SQL_TABLES declaration")
    return sorted(set(re.findall(r'"(silver_[a-z0-9_]+)"', m.group(1))))


def sync_runtime_warehouse(warehouse: Path) -> Path:
    runtime = warehouse.parent / "warehouse-runtime.duckdb"
    tmp = warehouse.parent / (runtime.name + ".sync-tmp")
    shutil.copy2(warehouse, tmp)
    os.replace(tmp, runtime)
    return runtime


def check_declared_tables(warehouse: Path,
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
                problems.append(f"{table}: declared table missing from warehouse")
                continue
            n = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            if n == 0:
                problems.append(f"{table}: declared table present but empty")
        return problems
    finally:
        con.close()


def check_salary_team_attribution(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if not {"silver_salaries", "silver_transactions"} <= present:
        return problems
    sal_cols = {r[0] for r in con.execute('DESCRIBE "silver_salaries"').fetchall()}
    txn_cols = {r[0] for r in con.execute('DESCRIBE "silver_transactions"').fetchall()}
    if not {"TEAM", "PLAYER_NAME", "_season"} <= sal_cols:
        return problems
    if not {"txn_date", "txn_type", "team_id"} <= txn_cols:
        return problems
    from shared.contracts import canonical_team_abbr, normalize_name
    from shared.tools._core import _STATIC_TEAMS
    team_abbr = {tid: abbr for abbr, _full, tid in _STATIC_TEAMS}
    sal_rows = con.execute(
        "SELECT PLAYER_NAME, PLAYER_ID, TEAM, ROW_KIND, SALARY, _season"
        " FROM silver_salaries").fetchall() if "SALARY" in sal_cols else []
    if not sal_rows:
        return problems
    latest = max(str(r[5] or "") for r in sal_rows)
    roster = [r for r in sal_rows
              if str(r[5] or "") == latest
              and str(r[3] or "roster") == "roster"]
    if not roster:
        return problems
    txn_rows = con.execute(
        "SELECT player, player_id, team, team_id, txn_type, txn_date"
        " FROM silver_transactions ORDER BY txn_date").fetchall()
    pid_key = lambda v: str(v).strip() if v is not None else ""
    txn_by_pid: dict[str, list] = {}
    txn_by_name: dict[str, list] = {}
    for player, pid, team, tid, ttype, tdate in txn_rows:
        abbr = team_abbr.get(int(tid)) if tid is not None else None
        if abbr is None:
            continue
        entry = (str(ttype or ""), str(tdate or ""), abbr)
        k = pid_key(pid)
        if k and k != "None":
            txn_by_pid.setdefault(k, []).append(entry)
        slug = str(player or "").replace("-", "").lower()
        if slug:
            txn_by_name.setdefault(slug, []).append(entry)
    affirming = {"signing", "trade"}
    findings = []
    for name, pid, team, _kind, salary, _season in roster:
        entries = txn_by_pid.get(pid_key(pid))
        if entries is None:
            entries = txn_by_name.get(normalize_name(name), [])
        if not entries:
            continue
        row_team = canonical_team_abbr(team)
        linked = {canonical_team_abbr(a) for _t, _d, a in entries}
        if row_team in linked:
            continue
        affirmed = [(d, a) for t, d, a in entries if t.lower() in affirming]
        if not affirmed:
            continue
        affirmed.sort()
        latest_date, latest_team = affirmed[-1]
        amount = f" ${float(salary):,.0f}" if salary is not None else ""
        findings.append(
            f"{name} roster row {row_team}{amount} — no transaction ever links"
            f" the player to {row_team}; latest team-affirming transaction"
            f" places them with {canonical_team_abbr(latest_team)} ({latest_date})")
    for f in sorted(set(findings)):
        problems.append(f"silver_salaries: team-attribution skew — {f}")
    return problems



TEAM_TRICODES_30 = frozenset({
    "ATL", "BKN", "BOS", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW",
    "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK",
    "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS",
})

TEAM_IDS_30 = frozenset({
    1610612737, 1610612751, 1610612738, 1610612766, 1610612741, 1610612739,
    1610612742, 1610612743, 1610612765, 1610612744, 1610612745, 1610612754,
    1610612746, 1610612747, 1610612763, 1610612748, 1610612749, 1610612750,
    1610612740, 1610612752, 1610612760, 1610612753, 1610612755, 1610612756,
    1610612757, 1610612758, 1610612759, 1610612761, 1610612762, 1610612764,
})


def check_money_value_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table in ("silver_salaries", "silver_contracts"):
        if table not in present:
            continue
        cols = {r[0]: str(r[1]) for r in con.execute(
            f'DESCRIBE "{table}"').fetchall()}
        money = [c for c in cols
                 if c in ("CAP_HIT", "GUARANTEED", "SALARY")
                 or c.startswith("SALARY_")]
        for c in sorted(money):
            ctype = cols[c].upper()
            if not any(k in ctype for k in ("DOUBLE", "FLOAT", "DECIMAL",
                                            "BIGINT", "INTEGER", "HUGEINT")):
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NOT NULL'
                f' AND ("{c}" < 0 OR isnan("{c}"::DOUBLE) OR isinf("{c}"::DOUBLE))'
            ).fetchone()[0]
            if n:
                examples = con.execute(
                    f'SELECT "{c}" FROM "{table}" WHERE "{c}" IS NOT NULL'
                    f' AND ("{c}" < 0 OR isnan("{c}"::DOUBLE) OR isinf("{c}"::DOUBLE))'
                    f" LIMIT 3").fetchall()
                problems.append(
                    f"{table}: {n} rows with negative/NaN/infinite {c}"
                    " — salary and cap-hit values must be non-negative finite"
                    f" (examples: {[r[0] for r in examples]})")
    return problems


def check_draft_pick_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_future_picks" not in present:
        return problems
    cols = {r[0] for r in con.execute('DESCRIBE "silver_future_picks"').fetchall()}
    if not {"DRAFT_YEAR", "ROUND", "ORIG_TEAM"} <= cols:
        return problems
    n = con.execute(
        'SELECT COUNT(*) FROM silver_future_picks WHERE "ROUND" IS NULL'
        ' OR "ROUND" NOT IN (1, 2)').fetchone()[0]
    if n:
        problems.append(
            f"silver_future_picks: {n} rows with ROUND outside {{1, 2}}"
            " — NBA drafts have exactly two rounds")
    rows = con.execute(
        "SELECT DISTINCT ORIG_TEAM FROM silver_future_picks"
        " WHERE ORIG_TEAM IS NOT NULL").fetchall()
    bad = sorted(str(r[0]) for r in rows if str(r[0]) not in TEAM_TRICODES_30)
    if bad:
        problems.append(
            "silver_future_picks: ORIG_TEAM values outside the canonical"
            f" 30-team tricodes: {bad[:6]}")
    null_orig = con.execute(
        "SELECT COUNT(*) FROM silver_future_picks WHERE ORIG_TEAM IS NULL"
    ).fetchone()[0]
    if null_orig:
        problems.append(
            f"silver_future_picks: {null_orig} rows with NULL ORIG_TEAM")
    total_dups = con.execute(
        'SELECT COUNT(*) FROM (SELECT DRAFT_YEAR, "ROUND", ORIG_TEAM'
        " FROM silver_future_picks GROUP BY 1, 2, 3 HAVING COUNT(*) > 1) q"
    ).fetchone()[0]
    if total_dups:
        dups = con.execute(
            'SELECT DRAFT_YEAR, "ROUND", ORIG_TEAM, COUNT(*) c'
            " FROM silver_future_picks GROUP BY 1, 2, 3 HAVING c > 1"
            " ORDER BY c DESC LIMIT 3").fetchall()
        problems.append(
            f"silver_future_picks: {total_dups} duplicate (DRAFT_YEAR, ROUND,"
            " ORIG_TEAM) pick keys — a franchise holds at most one of its own"
            f" pick per round (worst: {dups})")
    if "HELD_BY" in cols:
        vals = [r[0] for r in con.execute(
            'SELECT DISTINCT "HELD_BY" FROM silver_future_picks'
            ' WHERE "HELD_BY" IS NOT NULL').fetchall()]
        bad_holders: dict[str, list[str]] = {}
        for v in vals:
            invalid = [seg for seg in str(v).split(";")
                       if seg not in TEAM_TRICODES_30]
            for seg in invalid:
                bad_holders.setdefault(seg, []).append(str(v))
        if bad_holders:
            detail = "; ".join(
                f"'{seg}' in [{', '.join(sorted(set(v))[:3])}]"
                for seg, v in sorted(bad_holders.items())[:4])
            problems.append(
                "silver_future_picks: HELD_BY values with non-canonical team"
                " segments (semicolon-joined holder lists must carry only"
                f" 30-team tricodes): {detail}")
    return problems


def check_team_games_entity_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_team_games" not in present:
        return problems
    cols = {r[0] for r in con.execute('DESCRIBE "silver_team_games"').fetchall()}
    if not {"Team_ID", "Game_ID", "_season", "_entity"} <= cols:
        return problems
    dual = con.execute(
        "SELECT COUNT(*) FROM ("
        'SELECT _season, "Game_ID", "Team_ID" FROM silver_team_games '
        "GROUP BY 1, 2, 3 HAVING COUNT(DISTINCT _entity) > 1) q").fetchone()[0]
    if dual:
        worst = con.execute(
            'SELECT _season, "Game_ID", "Team_ID", COUNT(DISTINCT _entity) e '
            "FROM silver_team_games GROUP BY 1, 2, 3 HAVING e > 1 "
            "ORDER BY 1 DESC LIMIT 3").fetchall()
        problems.append(
            f"silver_team_games: {dual} (Game_ID, Team_ID) pairs materialized "
            "under multiple _entity values within a season — dual-entity "
            "layout double-counts every league-wide self-join; reseed the "
            f"current season so rows canonicalize to team:<tid>; worst: {worst}")
    mixed = con.execute(
        "SELECT COUNT(*) FROM ("
        "SELECT _season FROM silver_team_games "
        "GROUP BY _season HAVING COUNT(DISTINCT CASE "
        "WHEN _entity = 'league' THEN 'league' ELSE 'team' END) > 1) q"
    ).fetchone()[0]
    if mixed:
        seasons = [r[0] for r in con.execute(
            "SELECT DISTINCT _season FROM silver_team_games "
            "WHERE _entity = 'league' AND _season IN ("
            "SELECT DISTINCT _season FROM silver_team_games "
            "WHERE _entity != 'league') ORDER BY 1").fetchall()]
        problems.append(
            "silver_team_games: _entity='league' rows coexist with team-scoped "
            f"rows in {seasons} — the seeded layout is one entity per season; "
            "mixed layout means a partial legacy-write merge and self-joins "
            "mis-pair or double-count")
    league_rows = con.execute(
        "SELECT COUNT(*) FROM silver_team_games WHERE _entity = 'league'"
    ).fetchone()[0]
    if league_rows:
        seasons = [r[0] for r in con.execute(
            "SELECT DISTINCT _season FROM silver_team_games "
            "WHERE _entity = 'league' ORDER BY 1 DESC LIMIT 4").fetchall()]
        problems.append(
            f"silver_team_games: {league_rows} rows keyed _entity='league' in "
            f"{seasons} — the canonical layout is team:<tid> only; league-keyed "
            "rows are invisible to every keyed read (get_team_hub, "
            "get_scouting_report) and a uniform-league season escapes the "
            "dual/mixed layout checks above")
    mismatched = con.execute(
        "SELECT COUNT(*) FROM silver_team_games "
        "WHERE _entity != 'league' AND _entity != 'team:' || CAST(\"Team_ID\" "
        "AS VARCHAR)").fetchone()[0]
    if mismatched:
        problems.append(
            f"silver_team_games: {mismatched} rows whose _entity does not match "
            "team:<Team_ID> of the row — team-scoped readers key on "
            "_entity='team:<tid>' and miss misplaced rows")
    return problems


def check_team_identity_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table in ("silver_rosters", "silver_standings"):
        if table not in present:
            continue
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        for col in sorted(c for c in cols
                          if c in ("TEAM", "TEAM_ABBREVIATION", "TEAM_ABBR")):
            rows = con.execute(
                f'SELECT DISTINCT "{col}" FROM "{table}" WHERE "{col}" IS NOT NULL'
            ).fetchall()
            bad = sorted({str(r[0]) for r in rows
                          if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"{table}: {col} values outside the canonical 30-team"
                    f" tricodes: {bad[:6]}")
        for col in sorted(c for c in cols if c in ("TEAM_ID", "TeamID")):
            rows = con.execute(
                f'SELECT DISTINCT "{col}" FROM "{table}" WHERE "{col}" IS NOT NULL'
            ).fetchall()
            bad_ids = sorted({int(r[0]) for r in rows
                              if int(r[0]) not in TEAM_IDS_30})
            if bad_ids:
                problems.append(
                    f"{table}: {col} values outside the 30 franchise ids"
                    f" (franchise-stable across relocations): {bad_ids[:6]}")
    return problems


def split_invariant_severity(problems: list[str]) -> tuple[list[str], list[str]]:
    hard, warnings = [], []
    for p in problems:
        if any(p.startswith(table) and kind in p
               for table, kind in INVARIANT_WARN_ONLY):
            warnings.append(p)
        else:
            hard.append(p)
    return hard, warnings
