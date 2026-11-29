from pathlib import Path

import scripts.refresh_warehouse as refresh
from scripts.seed_draft import latest_completed_draft_end_year

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def test_draft_seeder_in_refresh_pipeline_before_capital() -> None:
    names = [entry[0] for entry in refresh.SEEDERS]
    assert "draft" in names
    assert names.index("draft") < names.index("draft_capital")


def test_latest_completed_draft_end_year() -> None:
    assert latest_completed_draft_end_year("2026-27") == 2027
    assert latest_completed_draft_end_year("1999-00") == 2000
    assert latest_completed_draft_end_year("2015-16") == 2016


def test_seeder_uses_current_season_not_completed() -> None:
    text = (SCRIPTS / "seed_draft.py").read_text()
    assert "current_season" in text
    assert "completed_season_for_date" not in text


def test_seeder_fails_loudly_when_latest_draft_missing() -> None:
    text = (SCRIPTS / "seed_draft.py").read_text()
    assert "freshness check failed" in text
    assert "raise SystemExit" in text
