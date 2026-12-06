import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse as rw

NON_PERGAME = st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=1, max_size=12).filter(
    lambda s: s != "pergame")


def flagged(path, completed="2025-26"):
    con = duckdb.connect(str(path), read_only=True)
    try:
        return rw.check_grain_rollover_invariants(con, completed=completed)
    finally:
        con.close()


@given(mode=NON_PERGAME)
@settings(max_examples=12, deadline=None)
def test_any_non_pergame_hustle_row_is_contamination(mode):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_hustle (per_mode VARCHAR)")
    con.execute("INSERT INTO silver_hist_hustle VALUES (?)", [mode])
    con.close()
    assert any("grain contamination" in p for p in flagged(path))


@given(n=st.integers(min_value=1, max_value=99))
@settings(max_examples=12, deadline=None)
def test_any_rapm_count_below_ridge_minimum_is_thin(n):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_rapm_prior (_season VARCHAR, rapm DOUBLE)")
    con.executemany("INSERT INTO silver_rapm_prior VALUES ('2025-26', 1.0)",
                    [()] * n)
    con.close()
    assert any("partial seed" in p for p in flagged(path, completed="2025-26"))


@given(n=st.integers(min_value=100, max_value=600))
@settings(max_examples=12, deadline=None)
def test_rapm_count_at_or_above_ridge_minimum_passes(n):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_rapm_prior (_season VARCHAR, rapm DOUBLE)")
    con.executemany("INSERT INTO silver_rapm_prior VALUES ('2025-26', 1.0)",
                    [()] * n)
    con.close()
    assert not any("partial seed" in p for p in flagged(path, completed="2025-26"))


@given(n=st.integers(min_value=1, max_value=399999).filter(lambda x: x < 4000))
@settings(max_examples=8, deadline=None)
def test_any_pbp_count_under_full_season_is_partial(n):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_pbp (_season VARCHAR, id BIGINT)")
    con.executemany("INSERT INTO silver_hist_pbp VALUES ('2024-25', 1)", [()] * n)
    con.close()
    assert any("partial season ingest" in p for p in flagged(path, completed=""))
