import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.direct_data import _draft_board  # noqa: E402


def _fixture():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_draft_boards (_season VARCHAR, BOARD VARCHAR, \"ORDER\" INTEGER, PLAYER_NAME VARCHAR, POSITION VARCHAR, SCHOOL VARCHAR, PLAYER_SLUG VARCHAR, TEAM_ABBREVIATION VARCHAR, HEIGHT VARCHAR, WEIGHT_LBS INTEGER, CLASS_YEAR VARCHAR, AGE FLOAT)")
    con.execute("INSERT INTO silver_draft_boards SELECT '2027', 'big_board', i, 'P' || i, 'G', 'U', 'p' || i, 'BOS', '6-4', 200, 'Fr', 19.5 FROM range(1, 4) t(i)")
    con.execute("CREATE TABLE silver_hist_draft (SEASON INTEGER, PLAYER_NAME VARCHAR)")
    con.execute("INSERT INTO silver_hist_draft VALUES (2026, 'Alpha'), (2026, 'Beta')")
    tables = {"silver_draft_boards", "silver_hist_draft"}
    return con, tables


def test_empty_board_carries_coverage_metadata():
    con, tables = _fixture()
    out = _draft_board(con, tables, "2026")
    assert out["ok"] is False
    assert out["rows"] == []
    assert out["available_seasons"] == ["2027"]
    assert "silver_hist_draft" in out["empty_meaning"]
    assert "2027" in out["empty_meaning"]
    assert out["hist_draft_rows"] == 2
    con.close()


def test_empty_board_without_hist_coverage_omits_count():
    con, tables = _fixture()
    out = _draft_board(con, tables, "2019")
    assert out["ok"] is False
    assert "hist_draft_rows" not in out
    assert out["available_seasons"] == ["2027"]
    con.close()


def test_populated_board_unaffected():
    con, tables = _fixture()
    out = _draft_board(con, tables, "2027")
    assert out["ok"] is True
    assert len(out["rows"]) == 3
    assert "empty_meaning" not in out
    assert "error" not in out
    con.close()


def test_default_season_resolves_latest():
    con, tables = _fixture()
    out = _draft_board(con, tables, "")
    assert out["season"] == "2027"
    assert out["ok"] is True
    con.close()
