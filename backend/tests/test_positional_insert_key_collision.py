import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb


def test_contract_overrides_rerun_with_player_key_column(tmp_path):
    import contract_overrides as co
    wh = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(wh))
    con.execute("CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, TEAM VARCHAR, _season VARCHAR, SALARY BIGINT)")
    con.execute("INSERT INTO silver_contracts VALUES ('Julian Champagnie', 'SAS', '2026-27', 15350000)")
    con.execute("CREATE TABLE silver_contract_overrides (player VARCHAR, team VARCHAR, season VARCHAR, kind VARCHAR, upstream_value BIGINT, corrected_value BIGINT, citation VARCHAR, proof VARCHAR, override_date VARCHAR, override_version INTEGER, applied_status VARCHAR, PLAYER_KEY VARCHAR, _season VARCHAR, _source VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.close()
    con = duckdb.connect(str(wh))
    outcome = co.apply_overrides(con)
    con.close()
    assert outcome["rows"] == 3
    con = duckdb.connect(str(wh), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_contract_overrides").fetchone()[0]
    con.close()
    assert n == 3


def test_leaderboard_insert_uses_named_columns():
    src = (Path(__file__).resolve().parent.parent / "shared" / "tools" / "league" / "leaderboards.py").read_text()
    assert "INSERT INTO leaderboard_snapshots (snapshot_date" in src


def test_no_positional_inserts_into_keyed_tables():
    scripts = Path(__file__).resolve().parent.parent / "scripts"
    offenders = []
    for path in scripts.glob("*.py"):
        for line in path.read_text().splitlines():
            stripped = line.strip()
            if "INSERT INTO silver_contract_overrides VALUES" in stripped:
                offenders.append(f"{path.name}: contract_overrides positional")
    assert not offenders
