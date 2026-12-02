import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb
from normalize_gamelog_game_ids import normalize


def _scratch(db):
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_DATE VARCHAR, HTM VARCHAR, VTM VARCHAR)")
    con.execute("INSERT INTO silver_shots VALUES ('0022500123', '20251105', 'SAC', 'GSW')")
    con.execute("CREATE TABLE silver_player_gamelogs (Game_ID VARCHAR, Player_ID INTEGER, GAME_DATE VARCHAR, _season VARCHAR, _source VARCHAR)")
    con.execute("INSERT INTO silver_player_gamelogs VALUES "
                "('202511050SAC', 100, 'Nov 5, 2025', '2025-26', 'basketball-reference'),"
                "('0022500001', 101, 'x', '2025-26', 'sportsdataverse:x'),"
                "('0022500002', 102, 'y', '2024-25', 'nba_api')")
    con.close()


def test_normalize_rewrites_bbref_ids_and_ledgers_remnant(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db)
    out = normalize(str(db))
    assert out["matched"] == 1
    assert out["unmatched"] == 0
    assert out["remnant_removed"] == 1
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT Game_ID, _season FROM silver_player_gamelogs ORDER BY Game_ID").fetchall()
    con.close()
    assert ("0022500123", "2025-26") in rows
    assert all(g.startswith("00") for g, _ in rows)
    assert all(s != "2024-25" for _, s in rows)
    import json
    ledger = json.loads((tmp_path / "warehouse.duckdb.repairs.json").read_text())
    assert ledger["silver_player_gamelogs"] == 1


def test_normalize_unmatched_rows_kept_not_dropped(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_DATE VARCHAR, HTM VARCHAR, VTM VARCHAR)")
    con.execute("CREATE TABLE silver_player_gamelogs (Game_ID VARCHAR, Player_ID INTEGER, GAME_DATE VARCHAR, _season VARCHAR, _source VARCHAR)")
    con.execute("INSERT INTO silver_player_gamelogs VALUES ('202511050SAC', 100, 'x', '2025-26', 'basketball-reference')")
    con.close()
    out = normalize(str(db))
    assert out["matched"] == 0
    assert out["unmatched"] == 1
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_player_gamelogs").fetchone()[0] == 1
    con.close()


def test_normalize_real_multiplayer_2024_25_survives(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_DATE VARCHAR, HTM VARCHAR, VTM VARCHAR)")
    con.execute("CREATE TABLE silver_player_gamelogs (Game_ID VARCHAR, Player_ID INTEGER, GAME_DATE VARCHAR, _season VARCHAR, _source VARCHAR)")
    for pid in range(100, 106):
        con.execute(f"INSERT INTO silver_player_gamelogs VALUES ('00224000{pid}', {pid}, 'x', '2024-25', 'nba_api')")
    con.close()
    out = normalize(str(db))
    assert out["remnant_removed"] == 0
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_player_gamelogs WHERE _season='2024-25'").fetchone()[0] == 6
    con.close()
