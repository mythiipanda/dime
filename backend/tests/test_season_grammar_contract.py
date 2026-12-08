import datetime as dt
import json
from pathlib import Path

import pytest

from shared import season_grammar
from shared.tools import argnorm, career_arc
from shared.tools._core import (
    calendar_last_completed_season, completed_season_for_date,
    current_class_year, current_season)

FIXTURE = json.loads((Path(__file__).resolve().parents[1] / "shared" / "season_grammar.json").read_text())


def test_boundary_constants_match_golden_fixture():
    boundary = FIXTURE["boundary"]
    assert season_grammar.SEASON_ROLLOVER_MONTH == boundary["rolloverMonth"]
    assert season_grammar.SEASON_START_MONTH == boundary["seasonStartMonth"]
    assert season_grammar.SEASON_START_DAY == boundary["seasonStartDay"]
    assert season_grammar.MIN_END_YEAR == boundary["minEndYear"]
    assert season_grammar.MAX_END_YEAR == boundary["maxEndYear"]
    assert season_grammar.SQL_MIN_END_YEAR == boundary["sqlMinEndYear"]
    assert season_grammar.SQL_MAX_END_YEAR == boundary["sqlMaxEndYear"]


def test_user_season_inputs_match_golden_fixture():
    for case in FIXTURE["userInputs"]:
        parsed = season_grammar.parse_user_season(case["input"])
        assert parsed.status == case["status"], case["input"]
        assert parsed.value == case["expected"], case["input"]


def test_argnorm_uses_same_user_season_grammar():
    for case in FIXTURE["userInputs"]:
        if case["status"] == "range":
            with pytest.raises(argnorm.ArgMiss):
                argnorm.canonical_season(case["input"])
        else:
            assert argnorm.canonical_season(case["input"]) == case["expected"], case["input"]


def test_strict_labels_match_golden_fixture():
    for case in FIXTURE["strictLabels"]:
        assert season_grammar.canonical_label(case["input"]) == case["expected"], case["input"]


def test_end_year_decoding_matches_golden_fixture():
    for case in FIXTURE["endYears"]:
        assert season_grammar.season_from_end_year(case["input"]) == case["expected"], case["input"]


def test_nba_season_id_decoding_matches_golden_fixture():
    for case in FIXTURE["nbaSeasonIds"]:
        assert season_grammar.season_from_nba_id(case["input"]) == case["expected"], case["input"]


def test_july_rollover_dates_match_golden_fixture():
    for case in FIXTURE["dates"]:
        day = dt.date.fromisoformat(case["date"])
        assert season_grammar.season_for_date(day) == case["current"], case["date"]
        assert season_grammar.completed_season_for_date(day) == case["completed"], case["date"]
        assert current_season(day) == case["current"], case["date"]
        assert completed_season_for_date(day) == case["completed"], case["date"]
        assert calendar_last_completed_season(day) == case["completed"], case["date"]
        assert current_class_year(day) == case["classYear"], case["date"]


def test_career_arc_current_fallback_is_dynamic(monkeypatch):
    monkeypatch.setattr(career_arc, "_tables", lambda: set())
    monkeypatch.setattr(career_arc, "current_calendar_season", lambda: "2039-40")
    assert career_arc._current_season_info() == ("2039-40", 2040)


def test_career_arc_has_no_hardcoded_current_season_constants():
    assert not hasattr(career_arc, "CURRENT_SEASON")
    assert not hasattr(career_arc, "CURRENT_END_YEAR")
