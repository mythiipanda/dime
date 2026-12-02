import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _make_db(path, ddl, rows=()):
    con = duckdb.connect(str(path))
    con.execute(ddl)
    if rows:
        table = ddl.split(None, 2)[2].split("(")[0].strip().strip('"')
        placeholders = ",".join("?" * len(rows[0]))
        con.executemany(f'INSERT INTO {table} VALUES ({placeholders})', rows)
    con.close()
    return path


def test_provenance_contract_flags_off_path_write(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_four_factors_team (_season VARCHAR, TEAM VARCHAR)",
        [("2026-27", "BOS")])
    problems = rw.check_provenance_column_contract(db)
    assert len(problems) == 1
    assert "silver_four_factors_team" in problems[0]
    assert "_source" in problems[0]
    assert "_fetched_at" in problems[0]
    assert "_entity" in problems[0]


def test_provenance_contract_passes_fully_annotated_table(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_example (_season VARCHAR, _source VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)",
        [("2026-27", "unit-test", "2026-12-02T00:00:00Z", "league")])
    assert rw.check_provenance_column_contract(db) == []


def test_provenance_contract_ignores_non_silver_tables(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE scratch_example (value INTEGER)",
        [(1,)])
    assert rw.check_provenance_column_contract(db) == []


def test_game_identity_gate_flags_leading_zero_loss(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, _season VARCHAR)",
        [("22600006", "2026-27")])
    problems = rw.check_game_identity_invariants(db)
    assert len(problems) == 1
    assert "silver_hist_shots" in problems[0]
    assert "non-canonical" in problems[0]
    assert "22600006" in problems[0]


def test_game_identity_gate_accepts_canonical_pre_2000_ids(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_hist_gamelogs (game_id VARCHAR, _season VARCHAR)",
        [("0049600003", "1996-97")])
    assert rw.check_game_identity_invariants(db) == []


def test_game_identity_gate_flags_season_suffix_mismatch(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_scoreboard (GAME_ID VARCHAR, _season VARCHAR)",
        [("0022600086", "2025-26")])
    problems = rw.check_game_identity_invariants(db)
    assert len(problems) == 1
    assert "season digits" in problems[0]
    assert "0022600086" in problems[0]


def test_game_identity_gate_accepts_matching_season_suffix(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_scoreboard (GAME_ID VARCHAR, _season VARCHAR)",
        [("0022500086", "2025-26")])
    assert rw.check_game_identity_invariants(db) == []


def test_game_identity_gate_does_not_duplicate_player_gamelog_format_gate(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        'CREATE TABLE silver_player_gamelogs ("Game_ID" VARCHAR, _season VARCHAR)',
        [("202510220MIL", "2025-26")])
    assert rw.check_game_identity_invariants(db) == []


def test_historical_slice_gate_flags_loss_masked_by_growth():
    before = {"silver_hist_gamelogs": {"2023-24": 100, "2024-25": 100}}
    after = {"silver_hist_gamelogs": {"2023-24": 50, "2024-25": 150}}
    problems = rw.check_historical_season_counts(before, after)
    assert len(problems) == 1
    assert "2023-24" in problems[0]
    assert "100 -> 50" in problems[0]
    assert "aggregate table counts" in problems[0]


def test_historical_slice_gate_passes_accumulation():
    before = {"silver_hist_gamelogs": {"2023-24": 100}}
    after = {"silver_hist_gamelogs": {"2023-24": 100, "2024-25": 120}}
    assert rw.check_historical_season_counts(before, after) == []


def test_historical_slice_gate_honors_documented_repair_removals():
    before = {"silver_hist_gamelogs": {"2023-24": 100}}
    after = {"silver_hist_gamelogs": {"2023-24": 90}}
    assert rw.check_historical_season_counts(
        before, after, intentional={"silver_hist_gamelogs": 10}) == []


def test_historical_slice_gate_flags_loss_beyond_documented_removals():
    before = {"silver_hist_gamelogs": {"2023-24": 100}}
    after = {"silver_hist_gamelogs": {"2023-24": 80}}
    problems = rw.check_historical_season_counts(
        before, after, intentional={"silver_hist_gamelogs": 10})
    assert len(problems) == 1
    assert "10 unexplained" in problems[0]


def test_snapshot_season_counts_groups_valid_season_labels(tmp_path):
    db = _make_db(
        tmp_path / "w.duckdb",
        "CREATE TABLE silver_hist_gamelogs (_season VARCHAR, value INTEGER)",
        [("2023-24", 1), ("2023-24", 2), ("2024-25", 3), ("1996-2025", 4)])
    assert rw.snapshot_season_counts(db) == {
        "silver_hist_gamelogs": {"2023-24": 2, "2024-25": 1}
    }


def test_contract_gates_are_wired_into_publish_path():
    source = (Path(__file__).resolve().parent.parent / "scripts"
              / "refresh_warehouse.py").read_text()
    assert "check_provenance_column_contract(warehouse)" in source
    assert "check_game_identity_invariants(warehouse)" in source
    assert "check_historical_season_counts(" in source
    assert "before_seasons" in source
