import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
import pytest

from shared import store


def _seed(path):
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_raptor_player ("
            "PLAYER_ID BIGINT, PLAYER_NAME VARCHAR, SEASON BIGINT, POSS DOUBLE, MP DOUBLE, "
            "RAPTOR_BOX_TOTAL DOUBLE, RAPTOR_ONOFF_TOTAL DOUBLE, RAPTOR_TOTAL DOUBLE, "
            "RAPTOR_OFFENSE DOUBLE, RAPTOR_DEFENSE DOUBLE, WAR_TOTAL DOUBLE, _season VARCHAR)"
        )
        con.executemany(
            "INSERT INTO silver_raptor_player VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(880000004, "Emir Kovic", 2021, 3200.0, 2400.0, 8.0, 2.0, 10.0, 9.0, 1.0, 12.0, "2020-21")],
        )
        con.execute(
            "CREATE TABLE silver_raptor_team ("
            "TEAM VARCHAR, _season VARCHAR, PLAYER_NAME VARCHAR, SEASON_TYPE VARCHAR)"
        )
        con.execute(
            "CREATE TABLE silver_rapm (player_id VARCHAR, name VARCHAR, rapm DOUBLE, possessions BIGINT, _season VARCHAR)"
        )
        con.executemany(
            "INSERT INTO silver_rapm VALUES (?, ?, ?, ?, ?)",
            [("990000001", "Kian Torrance", 4.1, 10000, "2025-26")],
        )
        con.execute(
            "CREATE TABLE silver_rapm_prior (player_id VARCHAR, name VARCHAR, rapm DOUBLE, possessions BIGINT, _season VARCHAR)"
        )
        con.executemany(
            "INSERT INTO silver_rapm_prior VALUES (?, ?, ?, ?, ?)",
            [("990000001", "Kian Torrance", 3.3, 12000, "2024-25"),
             ("990000001", "Kian Torrance", 1.9, 11000, "2023-24")],
        )
    finally:
        con.close()


@pytest.fixture()
def warehouse(tmp_path, monkeypatch):
    db = tmp_path / "raptor-fallback.duckdb"
    _seed(db)
    monkeypatch.setattr(store, "connect", lambda **_kw: duckdb.connect(str(db), read_only=True))
    return db


def test_post_raptor_season_substitutes_rapm_with_honest_disclosure(warehouse):
    from shared.tools.player.clutch_splits import get_raptor_history

    out = get_raptor_history.func("Kian Torrance", "2024-25")
    assert out["ok"] is True
    assert out["meta"]["metric"] == "RAPM"
    assert "never cite" in out["meta"]["substitution"].lower()
    assert out["rows"][0]["RAPM"] == 3.3
    assert out["rows"][0]["METRIC"] == "RAPM"
    assert "WAR" not in out["rows"][0]


def test_rapm_fallback_spans_prior_and_current_tables(warehouse):
    from shared.tools.player.clutch_splits import _rapm_fallback

    rows = _rapm_fallback("Kian Torrance", "")
    seasons = [r["SEASON"] for r in rows]
    assert seasons == sorted(seasons)
    assert "2023-24" in seasons and "2025-26" in seasons


def test_real_raptor_seasons_untouched(warehouse):
    from shared.tools.player.clutch_splits import get_raptor_history

    out = get_raptor_history.func("Emir Kovic", "2020-21")
    assert out["ok"] is True
    assert out["meta"]["source"] == "fivethirtyeight:raptor"
    assert out["rows"][0]["RAPTOR"] == 10.0
    assert out["rows"][0]["WAR"] == 12.0


def test_unknown_player_error_no_dead_end_pointer(warehouse):
    from shared.tools.player.clutch_splits import get_raptor_history

    out = get_raptor_history.func("Ghost Player", "2024-25")
    assert out["ok"] is False
    assert "silver_hist_player_seasons" not in out["error"]
    assert "silver_rapm" in out["error"]
