import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def test_rollback_invalidates_checkpoint(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    checkpoint = tmp_path / rw.CHECKPOINT_NAME
    warehouse.write_bytes(b"seeded-state")
    backup.write_bytes(b"pre-seed-state")
    checkpoint.write_text('{"completed": ["a", "b"], "before": {"t": 1}}')
    rw.rollback_copy(warehouse, backup)
    assert warehouse.read_bytes() == b"pre-seed-state"
    assert not checkpoint.exists()


def test_rollback_without_checkpoint_is_clean(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    warehouse.write_bytes(b"seeded-state")
    backup.write_bytes(b"pre-seed-state")
    rw.rollback_copy(warehouse, backup)
    assert warehouse.read_bytes() == b"pre-seed-state"


def test_seed_schedule_default_resolution_no_crash(monkeypatch):
    import seed_schedule
    monkeypatch.setattr(seed_schedule, "nba_teams", lambda: [])
    monkeypatch.setattr(seed_schedule, "seeded_seasons", lambda: set())
    monkeypatch.setattr(sys, "argv", ["seed_schedule.py"])
    assert seed_schedule.main() == 0


def test_seed_schedule_skips_present_teams_completed_season(monkeypatch):
    import seed_schedule
    teams = [{"abbreviation": "ATL", "id": 1}, {"abbreviation": "BOS", "id": 2}]
    monkeypatch.setattr(seed_schedule, "nba_teams", lambda: teams)
    monkeypatch.setattr(seed_schedule, "seeded_teams", lambda season: {"ATL"})
    monkeypatch.setattr(seed_schedule, "current_season", lambda: "2026-27")
    monkeypatch.setattr(seed_schedule, "calendar_last_completed_season", lambda: "2025-26")
    calls = []
    monkeypatch.setattr(seed_schedule, "seed_team_season",
                        lambda team, season, live: calls.append((team["abbreviation"], season)) or True)
    monkeypatch.setattr(sys, "argv", ["seed_schedule.py"])
    assert seed_schedule.main() == 0
    completed = [c for c in calls if c[1] != "2026-27"]
    assert completed and all(c[0] == "BOS" for c in completed)
    live_calls = [c for c in calls if c[1] == "2026-27"]
    assert len(live_calls) == 2
