import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
import pytest

from shared.possessions import derive_game_log, sanity_points

WAREHOUSE = Path(__file__).resolve().parents[1] / "data" / "warehouse.duckdb"


def game_rows(game_id: str):
    if not WAREHOUSE.exists():
        pytest.skip("warehouse fixture absent")
    con = duckdb.connect(str(WAREHOUSE), read_only=True)
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_hist_pbp" not in tables:
            pytest.skip("silver_hist_pbp absent")
        import polars as pl
        return pl.from_arrow(con.execute(
            "SELECT * FROM silver_hist_pbp WHERE game_id = ?",
            [game_id]).to_arrow_table()).to_dicts()
    finally:
        con.close()


def some_game() -> str:
    if not WAREHOUSE.exists():
        pytest.skip("warehouse fixture absent")
    con = duckdb.connect(str(WAREHOUSE), read_only=True)
    try:
        row = con.execute(
            "SELECT game_id FROM silver_hist_pbp WHERE _season = '2024-25' LIMIT 1"
        ).fetchone()
        if not row:
            pytest.skip("no rows")
        return row[0]
    finally:
        con.close()


def test_derive_full_game_points_consistent():
    gid = some_game()
    rows = game_rows(gid)
    derived, note = derive_game_log(rows, gid)
    assert derived, note
    assert len(derived) > 150
    ok, _ = sanity_points(derived)
    assert ok


def test_derived_rows_carry_full_contract():
    gid = some_game()
    derived, _ = derive_game_log(game_rows(gid), gid)
    row = derived[0]
    for key in ("possession_number", "period", "clock_in", "clock_out",
                "off_abbr", "def_abbr", "events", "points", "wpa_delta",
                "score_home_in", "score_away_in", "score_home_out", "score_away_out"):
        assert key in row
    assert isinstance(row["events"], list)
    assert row["score_home_out"] >= row["score_home_in"] or row["points"] == 0


def test_wpa_delta_sign_convention():
    gid = some_game()
    derived, _ = derive_game_log(game_rows(gid), gid)
    assert all(-1.0 <= r["wpa_delta"] <= 1.0 for r in derived)


def test_empty_rows_honest_failure():
    derived, note = derive_game_log([], "0000000000")
    assert derived is None
    assert "no pbp rows" in note


def test_tool_end_to_end():
    from shared.tools.possessions import get_possession_log

    gid = some_game()
    res = get_possession_log.invoke({"game_id": gid})
    assert res["ok"] is True
    assert len(res["rows"]) > 150
    assert res["meta"]["final_home"] + res["meta"]["final_away"] > 0
    last = res["rows"][-1]
    assert last["score_home_out"] == res["meta"]["final_home"]


def test_tool_period_filter():
    from shared.tools.possessions import get_possession_log

    gid = some_game()
    full = get_possession_log.invoke({"game_id": gid})
    q4 = get_possession_log.invoke({"game_id": gid, "period": 4})
    assert q4["ok"] is True
    assert 0 < len(q4["rows"]) < len(full["rows"])
    assert all(r["period"] == 4 for r in q4["rows"])


def test_tool_missing_game_honest():
    from shared.tools.possessions import get_possession_log

    res = get_possession_log.invoke({"game_id": "0029999999"})
    assert res["ok"] is False
    assert res["error"]
