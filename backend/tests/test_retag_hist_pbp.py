import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from retag_hist_pbp_seasons import retag

SCHEMA = """
CREATE TABLE silver_hist_pbp AS SELECT * FROM (
  VALUES
  ('0022500001', 1, 'PT11M02.00S', 17, 1001, NULL, '2025-26'),
  ('0022500001', 1, 'PT11M02.00S', 17, 1001, 'made_shot', '2025-26'),
  ('0022500001', 1, 'PT11M02.00S', 17, 1002, NULL, '2024-25'),
  ('0022400001', 1, 'PT10M00.00S', 5, 2001, NULL, '2023-24'),
  ('0022400001', 1, 'PT09M00.00S', 6, 2002, NULL, '2023-24')
) AS t(game_id, period, clock, action_number, person_id, event_type, _season)
"""


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(SCHEMA)
    con.close()
    return path


def rows(db):
    con = duckdb.connect(str(db), read_only=True)
    try:
        return con.execute(
            "SELECT game_id, person_id, event_type, _season FROM silver_hist_pbp ORDER BY game_id, person_id, event_type NULLS LAST"
        ).fetchall()
    finally:
        con.close()


def test_mistagged_rows_retagged_to_game_id_implied_season(db):
    out = retag(str(db))
    assert out["retagged"] == 3
    per_game = {}
    for r in rows(db):
        per_game.setdefault(r[0], set()).add(r[3])
    assert per_game["0022500001"] == {"2025-26"}
    assert per_game["0022400001"] == {"2024-25"}


def test_legacy_twin_dropped_only_when_rich_twin_exists(db):
    out = retag(str(db))
    assert out["deduped"] == 1
    remaining = rows(db)
    g1 = [r for r in remaining if r[0] == "0022500001" and r[1] == 1001]
    assert len(g1) == 1 and g1[0][2] == "made_shot"


def test_sole_copy_legacy_rows_are_kept(db):
    retag(str(db))
    remaining = rows(db)
    older = [r for r in remaining if r[0] == "0022400001"]
    assert len(older) == 2
    assert all(r[3] == "2024-25" for r in older)


def test_player_rows_sharing_action_number_survive(db):
    retag(str(db))
    remaining = rows(db)
    g1 = [r for r in remaining if r[0] == "0022500001"]
    persons = {r[1] for r in g1}
    assert persons == {1001, 1002}


def test_dedupe_removals_are_ledgered(db):
    retag(str(db))
    import json
    ledger = json.loads((db.parent / "w.duckdb.repairs.json").read_text())
    assert ledger["silver_hist_pbp"] == 1


def test_idempotent_on_second_run(db):
    retag(str(db))
    out = retag(str(db))
    assert out == {"retagged": 0, "deduped": 0, "season_fixed": 0}


SEASON_SCHEMA = """
CREATE TABLE silver_hist_pbp AS SELECT * FROM (
  VALUES
  ('0022100001', 1, 'PT11M02.00S', 17, 1001, 'made_shot', '2021-22', 2021),
  ('0022200001', 1, 'PT10M00.00S', 5, 2001, 'made_shot', '2022-23', 2023),
  ('0022500001', 1, 'PT09M00.00S', 6, 2002, 'made_shot', '2025-26', 2026)
) AS t(game_id, period, clock, action_number, person_id, event_type, _season, season)
"""


@pytest.fixture()
def season_db(tmp_path):
    path = tmp_path / "ws.duckdb"
    con = duckdb.connect(str(path))
    con.execute(SEASON_SCHEMA)
    con.close()
    return path


def test_integer_season_realigned_to_game_id_end_year(season_db):
    out = retag(str(season_db))
    assert out["season_fixed"] == 1
    con = duckdb.connect(str(season_db), read_only=True)
    rows = con.execute(
        "SELECT game_id, season FROM silver_hist_pbp ORDER BY game_id"
    ).fetchall()
    con.close()
    assert rows == [("0022100001", 2022), ("0022200001", 2023), ("0022500001", 2026)]


def test_integer_season_fix_idempotent(season_db):
    retag(str(season_db))
    out = retag(str(season_db))
    assert out["season_fixed"] == 0
