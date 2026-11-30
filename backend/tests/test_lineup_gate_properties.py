import sys
import tempfile
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

LU_DDL = ('CREATE TABLE silver_lineups (TEAM_ID BIGINT, GROUP_ID VARCHAR, '
          '_season VARCHAR, GP BIGINT, W BIGINT, L BIGINT, "MIN" DOUBLE)')
TG_DDL = ('CREATE TABLE silver_team_games ("Team_ID" BIGINT, _season VARCHAR, "MIN" DOUBLE)')


def make_db(lineup_rows, tg_rows):
    db = Path(tempfile.mkdtemp(prefix="lineup-gate-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute(LU_DDL)
    con.execute(TG_DDL)
    con.executemany("INSERT INTO silver_lineups VALUES (?,?,?,?,?,?,?)", lineup_rows)
    con.executemany("INSERT INTO silver_team_games VALUES (?,?,?)", tg_rows)
    con.close()
    return db


def problems(db):
    return rw.check_invariants(db, declared=[])


def healthy():
    lineups = [(1610612737, "g1", "2024-25", 5, 3, 2, 200.0),
               (1610612737, "g2", "2024-25", 8, 4, 4, 280.0)]
    tg = [(1610612737, "2024-25", 2400.0)]
    return lineups, tg


CANONICAL = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"


@pytest.mark.skipif(not CANONICAL.exists(), reason="canonical warehouse fixture not present")
def test_canonical_warehouse_flags_pre_refresh_duplication():
    probs = problems(CANONICAL)
    assert any("duplicated lineup keys" in p for p in probs), probs


@pytest.mark.skipif(not CANONICAL.exists(), reason="canonical warehouse fixture not present")
def test_canonical_warehouse_winloss_and_negativity_gates_pass():
    probs = problems(CANONICAL)
    leftovers = [p for p in probs if "silver_lineups" in p and "duplicated lineup keys" not in p]
    assert not leftovers, leftovers


def test_healthy_fixture_passes():
    lineups, tg = healthy()
    assert not [p for p in problems(make_db(lineups, tg)) if "silver_lineups" in p]


def test_winloss_corruption_flagged():
    lineups, tg = healthy()
    lineups[0] = (1610612737, "g1", "2024-25", 5, 5, 5, 200.0)
    probs = problems(make_db(lineups, tg))
    assert any("W+L != GP" in p for p in probs), probs


def test_negative_minutes_flagged():
    lineups, tg = healthy()
    lineups[0] = (1610612737, "g1", "2024-25", 5, 3, 2, -10.0)
    probs = problems(make_db(lineups, tg))
    assert any("negative minutes" in p for p in probs), probs


def test_double_counted_minutes_flagged():
    lineups, tg = healthy()
    lineups.append((1610612737, "g3", "2024-25", 60, 30, 30, 5000.0))
    probs = problems(make_db(lineups, tg))
    assert any("exceed silver_team_games minutes" in p for p in probs), probs


def test_measure_duplication_flagged():
    lineups, tg = healthy()
    lineups = lineups + list(lineups)
    probs = problems(make_db(lineups, tg))
    assert any("duplicated lineup keys" in p for p in probs), probs


def test_rotation_variance_not_flagged():
    lineups, tg = healthy()
    lineups[0] = (1610612737, "g1", "2024-25", 5, 3, 2, 550.0)
    probs = problems(make_db(lineups, tg))
    assert not [p for p in probs if "duplicated lineup keys" in p], probs


def test_missing_lineups_flagged():
    lineups, tg = healthy()
    lineups = [(team, g, s, gp, w, l, m * 0.01) for team, g, s, gp, w, l, m in lineups]
    probs = problems(make_db(lineups, tg))
    assert any("under 2% of team minutes" in p for p in probs), probs
