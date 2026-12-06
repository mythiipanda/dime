import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import contract_overrides as contract_mod
from seed_rookie_extensions import seed as seed_rookie_extensions
from shared import store
from shared.tools import league

EX = dict(max_examples=12, deadline=None, derandomize=True)

CONTRACT_TYPES = {
    "player": "VARCHAR", "team": "VARCHAR", "season": "VARCHAR",
    "kind": "VARCHAR", "upstream_value": "BIGINT",
    "corrected_value": "BIGINT", "citation": "VARCHAR", "proof": "VARCHAR",
    "override_date": "VARCHAR", "override_version": "INTEGER",
    "applied_status": "VARCHAR", "PLAYER_KEY": "VARCHAR",
    "_season": "VARCHAR", "_source": "VARCHAR", "_fetched_at": "VARCHAR",
    "_entity": "VARCHAR",
}
ROOKIE_TYPES = {
    "player_name": "VARCHAR", "txn_date": "VARCHAR", "team": "VARCHAR",
    "extension_type": "VARCHAR", "salaries_json": "VARCHAR",
    "options_json": "VARCHAR", "detail": "VARCHAR", "_source": "VARCHAR",
    "_season": "VARCHAR", "_fetched_at": "VARCHAR", "_entity": "VARCHAR",
    "PLAYER_KEY": "VARCHAR",
}
LEADERBOARD_TYPES = {
    "snapshot_date": "VARCHAR", "player": "VARCHAR", "team": "VARCHAR",
    "pts": "INTEGER", "rank": "INTEGER", "season": "VARCHAR",
    "PLAYER_KEY": "VARCHAR",
}


def create_permuted(con, table, columns, types):
    defs = ", ".join(f'"{c}" {types[c]}' for c in columns)
    con.execute(f'CREATE TABLE "{table}" ({defs})')


def permutation_of(columns):
    return st.permutations(list(columns))


@given(order=permutation_of(CONTRACT_TYPES))
@settings(**EX)
def test_contract_overrides_insert_independent_of_physical_column_order(order):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        con = duckdb.connect(str(db))
        con.execute("CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, TEAM VARCHAR, _season VARCHAR, SALARY BIGINT)")
        con.execute(
            "INSERT INTO silver_contracts VALUES "
            "('Julian Champagnie', 'SAS', '2026-27', 15350000),"
            "('Kam Jones', 'CHI', '2026-27', 1075459),"
            "('Myron Gardner', 'MIA', '2026-27', 2150917)")
        create_permuted(con, "silver_contract_overrides", order, CONTRACT_TYPES)
        outcome = contract_mod.apply_overrides(con)
        rows = con.execute(
            "SELECT player, kind, applied_status, upstream_value, corrected_value, PLAYER_KEY "
            "FROM silver_contract_overrides ORDER BY player").fetchall()
        con.close()
    assert outcome["rows"] == 3
    assert rows == [
        ("Julian Champagnie", "correction", "applied", 15350000, 13888889, None),
        ("Kam Jones", "exemption", "documented", 1075459, None, None),
        ("Myron Gardner", "exemption", "documented", 2150917, None, None),
    ]


@given(order=permutation_of(ROOKIE_TYPES))
@settings(**EX)
def test_rookie_extensions_insert_independent_of_physical_column_order(order):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        con = duckdb.connect(str(db))
        con.execute("CREATE TABLE silver_transactions(txn_date VARCHAR, player VARCHAR, team VARCHAR, detail VARCHAR)")
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-10-19', 'brandon-miller', 'CHA', "
            "'Charlotte Hornets re-signed forward Brandon Miller to a Rookie Scale Extension.')")
        salary_cols = ", ".join(f"{c} BIGINT" for c in
                                ["SALARY_2025_26", "SALARY_2026_27", "SALARY_2027_28", "SALARY_2028_29"])
        option_cols = ", ".join(f"{c} VARCHAR" for c in
                                ["OPTION_2025_26", "OPTION_2026_27", "OPTION_2027_28", "OPTION_2028_29"])
        con.execute(f"CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR, TEAM VARCHAR, {salary_cols}, {option_cols})")
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Brandon Miller', 'CHA', 15104626, 15104626, 36034483, 38917241, "
            "NULL, 'team', NULL, NULL)")
        create_permuted(con, "silver_rookie_extensions", order, ROOKIE_TYPES)
        con.close()
        outcome = seed_rookie_extensions(str(db), "2026-27")
        con = duckdb.connect(str(db), read_only=True)
        rows = con.execute(
            "SELECT player_name, team, extension_type, _season, _entity, PLAYER_KEY "
            "FROM silver_rookie_extensions").fetchall()
        con.close()
    assert outcome["rows"] == 1
    assert rows == [("Brandon Miller", "CHA", "Rookie Scale", "2026-27",
                     "txn:brandon-miller:2026-10-19", None)]


def use_store(path):
    old_db, old_lock = store.DB_PATH, store.LOCK_PATH
    store.DB_PATH = path
    store.LOCK_PATH = path.parent / ".write.lock"
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    return old_db, old_lock


def restore_store(saved):
    old_db, old_lock = saved
    store.DB_PATH, store.LOCK_PATH = old_db, old_lock
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


@given(order=permutation_of(LEADERBOARD_TYPES))
@settings(**EX)
def test_leaderboard_snapshot_insert_independent_of_physical_column_order(order):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        con = duckdb.connect(str(db))
        con.execute("CREATE TABLE silver_leaders_pts(PLAYER_ID BIGINT, PLAYER VARCHAR, TEAM VARCHAR, PTS INTEGER, RANK INTEGER, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_leaders_pts VALUES "
            "(101, 'Alpha Player', 'BOS', 100, 1, '2025-26'),"
            "(102, 'Beta Player', 'DEN', 90, 2, '2025-26')")
        create_permuted(con, "leaderboard_snapshots", order, LEADERBOARD_TYPES)
        con.close()
        saved = use_store(db)
        try:
            result = league.snapshot_leaderboard.invoke({"season": "2025-26"})
        finally:
            restore_store(saved)
        con = duckdb.connect(str(db), read_only=True)
        rows = con.execute(
            "SELECT player, team, pts, rank, season, PLAYER_KEY "
            "FROM leaderboard_snapshots ORDER BY rank").fetchall()
        con.close()
    assert result["ok"] is True, result
    assert rows == [
        ("Alpha Player", "BOS", 100, 1, "2025-26", None),
        ("Beta Player", "DEN", 90, 2, "2025-26", None),
    ]
