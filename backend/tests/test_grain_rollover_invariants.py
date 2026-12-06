import sys
import tempfile
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse as rw


def build():
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    return path


def flagged(path, completed="2025-26"):
    con = duckdb.connect(str(path), read_only=True)
    try:
        return rw.check_grain_rollover_invariants(con, completed=completed)
    finally:
        con.close()


def test_hustle_totals_grain_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_hustle (per_mode VARCHAR, n BIGINT)")
    con.execute("INSERT INTO silver_hist_hustle VALUES ('totals', 1)")
    con.close()
    probs = flagged(path)
    assert any("grain contamination" in p for p in probs)


def test_hustle_pergame_clean():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_hustle (per_mode VARCHAR, n BIGINT)")
    con.execute("INSERT INTO silver_hist_hustle VALUES ('pergame', 1)")
    con.close()
    assert flagged(path) == []


def test_rapm_prior_thin_season_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_rapm_prior (_season VARCHAR, rapm DOUBLE)")
    con.execute("INSERT INTO silver_rapm_prior VALUES ('2024-25', 1.0)")
    con.close()
    probs = flagged(path, completed="")
    assert any("partial seed" in p for p in probs)


def test_rapm_prior_rollover_stale_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_rapm_prior (_season VARCHAR, rapm DOUBLE)")
    con.executemany("INSERT INTO silver_rapm_prior VALUES ('2024-25', 1.0)",
                    [()] * 150)
    con.close()
    probs = flagged(path, completed="2025-26")
    assert any("rollover-stale priors" in p for p in probs)


def test_rapm_prior_current_passes():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_rapm_prior (_season VARCHAR, rapm DOUBLE)")
    con.executemany("INSERT INTO silver_rapm_prior VALUES ('2025-26', 1.0)",
                    [()] * 150)
    con.close()
    assert flagged(path, completed="2025-26") == []


def test_pbp_partial_season_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_pbp (_season VARCHAR, id BIGINT)")
    con.executemany("INSERT INTO silver_hist_pbp VALUES ('2024-25', 1)",
                    [()] * 1000)
    con.close()
    probs = flagged(path, completed="")
    assert any("partial season ingest" in p for p in probs)


def test_playtypes_stale_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_playtypes (_season VARCHAR, subject_kind VARCHAR)")
    con.execute("INSERT INTO silver_playtypes VALUES ('2024-25', 'player')")
    con.execute("INSERT INTO silver_playtypes VALUES ('2024-25', 'team')")
    con.close()
    probs = flagged(path, completed="2025-26")
    assert any("rollover-stale playtypes" in p for p in probs)


def test_playtypes_single_kind_flagged():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_playtypes (_season VARCHAR, subject_kind VARCHAR)")
    con.execute("INSERT INTO silver_playtypes VALUES ('2025-26', 'player')")
    con.close()
    probs = flagged(path, completed="2025-26")
    assert any("coverage incomplete" in p for p in probs)


def test_missing_tables_skip():
    path = build()
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE unrelated (a BIGINT)")
    con.close()
    assert flagged(path) == []
