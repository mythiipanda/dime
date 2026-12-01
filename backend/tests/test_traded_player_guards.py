import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)


def make_db(ddl_rows):
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="tradeguard-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for ddl, rows in ddl_rows:
        con.execute(ddl)
        if rows:
            ncols = len(rows[0])
            ph = ",".join(["?"] * ncols)
            table = ddl.split(None, 3)[2].split("(")[0].strip().strip('"')
            con.executemany(f"INSERT INTO {table} VALUES ({ph})", rows)
    con.close()
    return db


def test_tot_rows_flagged_in_player_season():
    db = make_db([(
        "CREATE TABLE silver_player_season(PLAYER_ID BIGINT, TEAM VARCHAR, _season VARCHAR, _source VARCHAR)",
        [(1, "TOT", "2024-25", "x"), (2, "LAL", "2024-25", "x")])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    hits = [p for p in probs if "TOT" in p]
    assert hits and "1 TOT rows" in hits[0], f"TOT passthrough must be flagged exactly: {probs}"


def test_final_team_attribution_clean():
    db = make_db([(
        "CREATE TABLE silver_player_season(PLAYER_ID BIGINT, TEAM VARCHAR, _season VARCHAR, _source VARCHAR)",
        [(1, "LAL", "2024-25", "x"), (2, "GSW", "2024-25", "x")])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    assert not [p for p in probs if "TOT" in p], (
        f"end-team attribution must not false-positive: {probs}")


def test_tot_rows_flagged_in_hist_player_seasons():
    db = make_db([(
        "CREATE TABLE silver_hist_player_seasons(player_id BIGINT, team_abbreviation VARCHAR, _season VARCHAR, _source VARCHAR)",
        [(1, "TOT", "2024-25", "x")])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    assert any("TOT" in p for p in probs), "hist TOT passthrough must be flagged"


def test_uniqueness_keys_registered():
    assert rw.UNIQUENESS_KEYS["silver_player_season"] == "(PLAYER_ID, _season)"
    assert rw.UNIQUENESS_KEYS["silver_hist_player_seasons"] == "(player_id, _season)"


def test_player_season_dedupe_keyed():
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="tradeguard-dedupe-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_player_season(PLAYER_ID BIGINT, TEAM VARCHAR, _season VARCHAR)")
    con.execute("INSERT INTO silver_player_season VALUES (1, 'LAL', '2024-25'), (1, 'LAL', '2024-25')")
    con.close()
    removed = rw.dedupe_unique_tables(db)
    assert removed.get("silver_player_season") == 1, "player-season dupes must be deduped by key"
