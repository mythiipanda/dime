import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import cap_hit_invariants as chi


@pytest.fixture()
def con():
    c = duckdb.connect(":memory:")
    c.execute("create table silver_contracts (PLAYER_NAME varchar, TEAM varchar, SEASON_YEAR int, SALARY double, CAP_HIT double, TERMINATED boolean, _season varchar)")
    c.execute("create table silver_cap_players (player varchar, team varchar, salary double)")
    yield c
    c.close()


def test_clean_rows_zero_violations(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, false, '2026-27')")
    bad, n = chi.check_cap_hit_present(con)
    assert bad == 0 and n == 1
    rows, total = chi.check_salary_cap_hit_internal(con)
    assert rows == [] and total == 1


def test_null_cap_hit_flagged(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, null, false, '2026-27')")
    bad, n = chi.check_cap_hit_present(con)
    assert bad == 1 and n == 1


def test_negative_cap_hit_flagged(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, -5.0, false, '2026-27')")
    bad, n = chi.check_cap_hit_present(con)
    assert bad == 1 and n == 1


def test_internal_divergence_detected(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 200.0, false, '2026-27')")
    rows, total = chi.check_salary_cap_hit_internal(con)
    assert len(rows) == 1 and rows[0][0] == 'A'


def test_sub_dollar_rounding_not_flagged(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.4, 100.5, false, '2026-27')")
    rows, _ = chi.check_salary_cap_hit_internal(con)
    assert rows == []


def test_cross_source_agreement_zero_violations(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, false, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 100.0)")
    rows, total = chi.check_cross_source_player_salary(con)
    assert rows == [] and total == 1


def test_cross_source_divergence_detected(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, false, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 102000.0)")
    rows, total = chi.check_cross_source_player_salary(con)
    assert len(rows) == 1 and rows[0][0] == 'A' and total == 1


def test_cross_source_small_drift_within_tolerance(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, false, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 100.5)")
    rows, total = chi.check_cross_source_player_salary(con)
    assert rows == [] and total == 1


def test_terminated_rows_excluded(con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, true, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 999000.0)")
    rows, total = chi.check_cross_source_player_salary(con)
    assert rows == [] and total == 0


def test_team_mismatch_not_joined(con):
    con.execute("insert into silver_contracts values ('A', 'BOS', 2026, 100.0, 100.0, false, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 100.0)")
    rows, total = chi.check_cross_source_player_salary(con)
    assert rows == [] and total == 0


def test_end_to_end_runner_shape(tmp_path, con):
    con.execute("insert into silver_contracts values ('A', 'LAL', 2026, 100.0, 100.0, false, '2026-27')")
    con.execute("insert into silver_cap_players values ('A', 'LAL', 100.0)")
    path = tmp_path / "w.duckdb"
    con.execute(f"copy (select * from silver_contracts) to '{tmp_path}/c.csv' (header)")
    con.execute(f"copy (select * from silver_cap_players) to '{tmp_path}/p.csv' (header)")
    con.close()
    w = duckdb.connect(str(path))
    w.execute("create table silver_contracts as select * from read_csv_auto(?, header=true)", [str(tmp_path / "c.csv")])
    w.execute("create table silver_cap_players as select * from read_csv_auto(?, header=true)", [str(tmp_path / "p.csv")])
    w.close()
    findings = chi.check_cap_hit_invariants(path)
    assert findings["cap_hit_present"]["violations"] == 0
    assert findings["salary_cap_hit_internal"]["violations"] == 0
    assert findings["cross_source_player_salary"]["violations"] == 0
    assert findings["cross_source_player_salary"]["checked"] == 1
