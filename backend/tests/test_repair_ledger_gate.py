import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb

import refresh_warehouse as rw


def test_documented_repair_shrink_passes():
    before = {"silver_boxscores_ext": 430373}
    after = {"silver_boxscores_ext": 373036}
    ok, problems = rw.check_counts(before, after, allow_shrink=False,
                                   intentional={"silver_boxscores_ext": 57777})
    assert ok, problems


def test_shrink_beyond_documented_still_flags():
    before = {"silver_boxscores_ext": 430373}
    after = {"silver_boxscores_ext": 300000}
    ok, problems = rw.check_counts(before, after, allow_shrink=False,
                                   intentional={"silver_boxscores_ext": 57777})
    assert not ok
    assert any("beyond the" in p for p in problems)


def test_undocumented_shrink_still_flags():
    before = {"t": 1000}
    after = {"t": 900}
    ok, _ = rw.check_counts(before, after, allow_shrink=False,
                            intentional={"other_table": 100})
    assert not ok


def test_repair_writes_ledger(tmp_path):
    import repair_boxscores_ext as rbe
    wh = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(wh))
    con.execute("CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID VARCHAR, PLAYER_ID VARCHAR, MINUTES VARCHAR)")
    con.execute("INSERT INTO silver_boxscores_ext VALUES ('001', 'A', '1', '10'), ('001', 'A', '1', '10'), ('001', 'A', '2', '5')")
    con.close()
    before, after, _ = rbe.repair(wh)
    ledger = json.loads((tmp_path / "warehouse.duckdb.repairs.json").read_text())
    assert ledger["silver_boxscores_ext"] == 1
    assert after == 2


def test_dedupe_writes_ledger(tmp_path):
    import dedupe_gamelogs_sources as dgs
    wh = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(wh))
    con.execute("CREATE TABLE silver_player_gamelogs (Player_ID VARCHAR, GAME_DATE VARCHAR, _source VARCHAR, _season VARCHAR)")
    con.execute("INSERT INTO silver_player_gamelogs VALUES ('1', '2026-01-01', 'basketball-reference', '2025-26'), ('1', '2026-01-01', 'sportsdataverse:x', '2025-26'), ('2', '2026-01-02', 'sportsdataverse:x', '2025-26')")
    con.close()
    n = dgs.dedupe(str(wh))
    assert n == 1
    ledger = json.loads((tmp_path / "warehouse.duckdb.repairs.json").read_text())
    assert ledger["silver_player_gamelogs"] == 1
    con = duckdb.connect(str(wh), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_player_gamelogs").fetchone()[0] == 2
    con.close()


def test_load_repair_ledger_missing_file(tmp_path):
    assert rw.load_repair_ledger(tmp_path / "nope.duckdb") == {}
