import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.sql_exec import sql_exec


def test_sql_exec_description_carries_the_column_casing_digest():
    desc = sql_exec.description
    assert "silver_hist_* tables are lowercase" in desc
    assert "no season_type column" in desc
    assert "shot_result" in desc
    assert "shot_made_flag" in desc
    assert "season_type_id" in desc
    assert "off_player_1" in desc
    assert "GROUP_SET" in desc
    assert "DESCRIBE <table> instead of guessing" in desc


def test_sql_exec_description_digest_matches_warehouse_columns():
    warehouse = Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"
    if not warehouse.exists():
        pytest.skip("warehouse fixture absent")
    import duckdb

    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        def cols(table):
            return [r[0] for r in con.execute(f"select * from {table} limit 0").description]

        hps = cols("silver_hist_player_seasons")
        assert "season_type" not in hps
        assert "season" in hps and "_season" in hps

        shots = cols("silver_hist_shots")
        assert "shot_result" in shots
        assert "shot_made_flag" not in shots
        assert "shot_attempted_flag" not in shots
        assert "season_type_id" in shots

        poss = cols("silver_hist_possessions")
        assert "offense_team_id" in poss
        for i in range(1, 6):
            assert f"off_player_{i}" in poss

        lineups = cols("silver_lineups")
        assert "GROUP_SET" in lineups
        assert "TEAM_ABBREVIATION" in lineups

        box = cols("silver_boxscores")
        assert "teamTricode" in box
        assert "team_abbreviation" not in box

        salaries = cols("silver_salaries")
        assert "PLAYER_NAME" in salaries
        assert "TEAM" in salaries
    finally:
        con.close()
