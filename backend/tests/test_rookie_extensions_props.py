import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb
import pytest

from seed_rookie_extensions import parse_detail, seed

TXDDL = ("CREATE TABLE silver_transactions(txn_date VARCHAR, txn_type VARCHAR, "
         "player VARCHAR, player_id DOUBLE, team VARCHAR, team_id BIGINT, detail VARCHAR, "
         "group_sort INTEGER, additional_sort INTEGER, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR)")
SALDDL = ("CREATE TABLE silver_salaries(PLAYER_NAME VARCHAR, TEAM VARCHAR, "
          "SALARY_2025_26 BIGINT, GUARANTEED BIGINT, _source VARCHAR, _season VARCHAR, "
          "_fetched_at VARCHAR, _entity VARCHAR, BREF_SLUG VARCHAR, SALARY_2026_27 BIGINT, "
          "OPTION_2026_27 VARCHAR, SALARY BIGINT, SALARY_2027_28 BIGINT, OPTION_2027_28 VARCHAR, "
          "SALARY_2028_29 BIGINT, OPTION_2028_29 VARCHAR)")


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(TXDDL)
    con.execute(SALDDL)
    con.execute(
        "INSERT INTO silver_transactions VALUES "
        "('2026-10-19','Signing','brandon-miller',1.0,'CHA',1,"
        "'Charlotte Hornets re-signed forward Brandon Miller to a Rookie Scale Extension.',"
        "1,1,'x','2026-27','t'),"
        "('2026-10-10','Signing','brandin-podziemski',2.0,'GSW',2,"
        "'Golden State Warriors re-signed guard Brandin Podziemski to a Rookie Scale Extension.',"
        "1,1,'x','2026-27','t'),"
        "('2026-07-01','Signing','vet-player',3.0,'LAL',3,"
        "'Los Angeles Lakers re-signed center Vet Player to a Veteran Extension.',"
        "1,1,'x','2026-27','t'),"
        "('2026-07-02','Signing','plain-signing',4.0,'LAL',3,"
        "'Los Angeles Lakers signed guard Plain Signing.',"
        "1,1,'x','2026-27','t')")
    con.execute(
        "INSERT INTO silver_salaries VALUES "
        "('Brandon Miller','CHA',15104626,NULL,'x','2026-27','t','e','millebr02',"
        "15104626,'team',NULL,36034483,NULL,38917241,NULL)")
    con.close()
    return path


def test_parse_detail_extracts_name_and_kind():
    assert parse_detail("Charlotte Hornets re-signed forward Brandon Miller to a Rookie Scale Extension.") == ("Brandon Miller", "Rookie Scale")
    assert parse_detail("Los Angeles Lakers re-signed center Vet Player to a Veteran Extension.") == ("Vet Player", "Veteran")
    assert parse_detail("Team re-signed guard-forward Two Way to a Rookie Scale Extension.") == ("Two Way", "Rookie Scale")
    assert parse_detail("Los Angeles Lakers signed guard Plain Signing.") is None


def test_seed_extracts_extension_rows_only(db):
    out = seed(str(db), "2026-27")
    assert out["rows"] == 3
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT player_name, extension_type FROM silver_rookie_extensions ORDER BY 1").fetchall()
    con.close()
    assert rows == [("Brandin Podziemski", "Rookie Scale"), ("Brandon Miller", "Rookie Scale"), ("Vet Player", "Veteran")]


def test_provenance_detail_carried_verbatim(db):
    seed(str(db), "2026-27")
    con = duckdb.connect(str(db), read_only=True)
    detail = con.execute("SELECT detail FROM silver_rookie_extensions WHERE player_name='Brandon Miller'").fetchone()[0]
    src = con.execute("SELECT detail FROM silver_transactions WHERE player='brandon-miller'").fetchone()[0]
    con.close()
    assert detail == src


def test_salary_stream_attached_when_matchable(db):
    seed(str(db), "2026-27")
    con = duckdb.connect(str(db), read_only=True)
    row = con.execute("SELECT salaries_json FROM silver_rookie_extensions WHERE player_name='Brandon Miller'").fetchone()
    unmatched = con.execute("SELECT salaries_json FROM silver_rookie_extensions WHERE player_name='Brandin Podziemski'").fetchone()
    con.close()
    import json
    sal = json.loads(row[0])
    assert sal.get("2027-28") == 36034483
    assert unmatched[0] is None


def test_seed_idempotent(db):
    seed(str(db), "2026-27")
    seed(str(db), "2026-27")
    con = duckdb.connect(str(db), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_rookie_extensions").fetchone()[0]
    con.close()
    assert n == 3


def test_extension_types_limited_to_known_classes(db):
    seed(str(db), "2026-27")
    con = duckdb.connect(str(db), read_only=True)
    kinds = {r[0] for r in con.execute("SELECT DISTINCT extension_type FROM silver_rookie_extensions").fetchall()}
    con.close()
    assert kinds <= {"Rookie Scale", "Veteran"}
