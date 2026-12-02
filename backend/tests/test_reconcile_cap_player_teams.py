import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from reconcile_cap_player_teams import reconcile


def make_db(path, cap_rows, sal_rows, box_rows=()):
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_cap_players (player VARCHAR, team VARCHAR, salary BIGINT, PLAYER_KEY VARCHAR)")
    con.execute("CREATE TABLE silver_salaries (PLAYER_KEY VARCHAR, PLAYER_ID BIGINT, TEAM VARCHAR, ROW_KIND VARCHAR, SALARY_2026_27 BIGINT)")
    con.execute("CREATE TABLE silver_boxscores (PLAYER_ID BIGINT, teamTricode VARCHAR, GAME_ID VARCHAR, _season VARCHAR)")
    for r in cap_rows:
        con.execute("INSERT INTO silver_cap_players VALUES (?, ?, ?, ?)", r)
    for r in sal_rows:
        con.execute("INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?)", r)
    for r in box_rows:
        con.execute("INSERT INTO silver_boxscores VALUES (?, ?, ?, ?)", r)
    con.close()
    return path


def cap_state(db):
    con = duckdb.connect(str(db), read_only=True)
    rows = sorted(con.execute("SELECT player, team FROM silver_cap_players").fetchall())
    con.close()
    return rows


def test_traded_player_reassigned_to_boxscore_team(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Giannis Antetokounmpo", "MIL", 58456566, "giannisantetokounmpo")],
        [("giannisantetokounmpo", 34, "MIA", "roster", 58456566)],
        [(34, "MIA", "0022600100", "2026-27")],
    )
    out = reconcile(str(db))
    assert out["reassigned"] == 1
    assert out["boxscore"] == 1
    assert cap_state(db) == [("Giannis Antetokounmpo", "MIA")]


def test_dead_money_hit_stays_with_waiving_team(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Devin Carter", "ATL", 5158080, "devincarter")],
        [("devincarter", 99, "ATL", "dead_money", 5158080)],
        [(99, "BOS", "0022600100", "2026-27")],
    )
    out = reconcile(str(db))
    assert out["reassigned"] == 0
    assert cap_state(db) == [("Devin Carter", "ATL")]


def test_dead_money_row_pins_hit_even_when_cap_team_wrong(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Cam Whitmore", "WAS", 5458310, "camwhitmore")],
        [("camwhitmore", 98, "CLE", "dead_money", 5458310)],
        [(98, "DEN", "0022600100", "2026-27")],
    )
    out = reconcile(str(db))
    assert out["reassigned"] == 1
    assert out["dead_money"] == 1
    assert cap_state(db) == [("Cam Whitmore", "CLE")]


def test_roster_fallback_without_boxscore_rows(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Injured Player", "DAL", 1000000, "injuredplayer")],
        [("injuredplayer", 97, "NYK", "roster", 1000000)],
        [],
    )
    out = reconcile(str(db))
    assert out["reassigned"] == 1
    assert out["roster_fallback"] == 1
    assert cap_state(db) == [("Injured Player", "NYK")]


def test_correct_rows_untouched(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Jalen Johnson", "ATL", 30000000, "jalenjohnson")],
        [("jalenjohnson", 96, "ATL", "roster", 30000000)],
        [(96, "ATL", "0022600100", "2026-27")],
    )
    out = reconcile(str(db))
    assert out["reassigned"] == 0
    assert cap_state(db) == [("Jalen Johnson", "ATL")]


def test_multi_contract_player_rows_match_by_amount(tmp_path):
    db = make_db(
        tmp_path / "w.duckdb",
        [("Stretch Player", "MIL", 20000000, "stretchplayer"),
         ("Stretch Player", "MIL", 1500000, "stretchplayer")],
        [("stretchplayer", 95, "MIL", "dead_money", 20000000),
         ("stretchplayer", 95, "POR", "roster", 1500000)],
        [(95, "POR", "0022600100", "2026-27")],
    )
    out = reconcile(str(db))
    teams = sorted(t for _, t in cap_state(db))
    assert teams == ["MIL", "POR"]
    assert out["reassigned"] == 1


def test_missing_tables_noop(tmp_path):
    con = duckdb.connect(str(tmp_path / "w.duckdb"))
    con.execute("CREATE TABLE other (a INT)")
    con.close()
    out = reconcile(str(tmp_path / "w.duckdb"))
    assert out["reassigned"] == 0
