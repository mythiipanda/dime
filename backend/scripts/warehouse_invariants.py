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


def check_shot_combine_contract_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}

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
