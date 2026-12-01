JOIN_COVERAGE_CEILINGS = [
    {
        "child": "silver_salaries",
        "parent": "silver_player_season",
        "max_orphan_rate": 0.07,
        "rationale": ("salary rows for unsigned/out-of-league players "
                      "(dead money, stashes) and the unfixable nickname class "
                      "(Ronald-vs-Ron Holland) are legitimate orphans; "
                      "measured 4.1% at key-materialization time"),
    },
    {
        "child": "silver_draft_boards",
        "parent": "silver_prospect_stats",
        "max_orphan_rate": 0.20,
        "rationale": ("board-ranked prospects without college/international "
                      "stats rows (international stash, injury year); "
                      "measured 14.5% at key-materialization time"),
    },
]

MAX_NULL_KEY_RATE = 0.05


def check_join_coverage(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SELECT table_name FROM information_schema.tables").fetchall()}
    keyed = {}
    for table in sorted(present):
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        if "PLAYER_KEY" in cols:
            keyed[table] = cols
    from shared.store.queries import PLAYER_NAME_COLUMNS
    for table, cols in keyed.items():
        name_col = next((c for c in PLAYER_NAME_COLUMNS if c in cols), None)
        if name_col is None:
            continue
        total, unkeyed = con.execute(
            f'SELECT COUNT(*), COUNT(*) FILTER (WHERE "PLAYER_KEY" IS NULL) '
            f'FROM "{table}" WHERE "{name_col}" IS NOT NULL '
            f"AND CAST(\"{name_col}\" AS VARCHAR) != ''"
        ).fetchone()
        if total and unkeyed / total > MAX_NULL_KEY_RATE:
            problems.append(
                f"{table}: {unkeyed}/{total} rows with a player name but NULL "
                f"PLAYER_KEY ({100 * unkeyed / total:.1f}% > "
                f"{100 * MAX_NULL_KEY_RATE:.0f}% ceiling) — key materialization regression")
    for spec in JOIN_COVERAGE_CEILINGS:
        child, parent = spec["child"], spec["parent"]
        if child not in keyed or parent not in keyed:
            continue
        orphans, total = con.execute(
            f'SELECT COUNT(DISTINCT c."PLAYER_KEY"), '
            f'(SELECT COUNT(DISTINCT "PLAYER_KEY") FROM "{parent}" WHERE "PLAYER_KEY" IS NOT NULL) '
            f'FROM "{child}" c WHERE c."PLAYER_KEY" IS NOT NULL AND NOT EXISTS '
            f'(SELECT 1 FROM "{parent}" p WHERE p."PLAYER_KEY" = c."PLAYER_KEY")',
        ).fetchone()
        child_total = con.execute(
            f'SELECT COUNT(DISTINCT "PLAYER_KEY") FROM "{child}" WHERE "PLAYER_KEY" IS NOT NULL'
        ).fetchone()[0]
        if child_total and orphans / child_total > spec["max_orphan_rate"]:
            problems.append(
                f"{child} -> {parent}: {orphans}/{child_total} orphan PLAYER_KEYs "
                f"({100 * orphans / child_total:.1f}% > "
                f"{100 * spec['max_orphan_rate']:.0f}% ceiling) — join-coverage "
                f"regression beyond documented legit classes ({spec['rationale'][:80]}...)")
    return problems
