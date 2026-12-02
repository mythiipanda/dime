import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import refresh_warehouse as rw
from shared import store

season_label = st.integers(min_value=1996, max_value=2027).map(
    lambda year: f"{year}-{(year + 1) % 100:02d}")


def write_possessions(path, seasons):
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_possessions (_season VARCHAR)")
    con.executemany("INSERT INTO silver_hist_possessions VALUES (?)",
                    [(season,) for season in seasons])
    con.close()


@given(seasons=st.lists(season_label, min_size=1, max_size=12))
@settings(max_examples=20, deadline=None, derandomize=True)
def test_stints_plan_is_exactly_target_warehouse_distinct_sorted_seasons(seasons):
    with tempfile.TemporaryDirectory() as td:
        target = Path(td) / "chain.duckdb"
        decoy = Path(td) / "canonical.duckdb"
        write_possessions(target, seasons)
        write_possessions(decoy, ["1995-96"])
        with patch.object(store, "CANONICAL_DB_PATH", decoy):
            plan = rw._stints_season_plan(target)
    assert plan == sorted(set(seasons))
    assert "1995-96" not in plan


@given(seasons=st.lists(season_label, min_size=1, max_size=8),
       extra_nulls=st.integers(min_value=0, max_value=4))
@settings(max_examples=15, deadline=None, derandomize=True)
def test_stints_plan_ignores_null_seasons_without_dropping_valid_rows(seasons, extra_nulls):
    rows = seasons + [None] * extra_nulls
    with tempfile.TemporaryDirectory() as td:
        target = Path(td) / "chain.duckdb"
        write_possessions(target, rows)
        plan = rw._stints_season_plan(target)
    assert plan == sorted(set(seasons))
