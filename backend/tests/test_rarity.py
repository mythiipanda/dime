import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.rarity import _game_where, _scope_clause, _season_label, _thresholds


def test_season_label_accepts_year_or_consecutive_pair():
    assert _season_label("2020", "start_season") == "2020-21"
    assert _season_label("2020-21", "start_season") == "2020-21"


def test_season_label_rejects_nonconsecutive_pair():
    with pytest.raises(ValueError, match="consecutive"):
        _season_label("2020-22", "start_season")


def test_scope_clause_defaults_to_regular_season_game_ids():
    assert _scope_clause("regular-season") == "substr(b.GAME_ID, 1, 3) = '002'"
    assert _scope_clause("playoffs") == "substr(b.GAME_ID, 1, 3) = '004'"
    assert _scope_clause("all") == "substr(b.GAME_ID, 1, 3) in ('002', '004')"
    with pytest.raises(ValueError):
        _scope_clause("preseason")


def test_thresholds_require_at_least_one_stat():
    with pytest.raises(ValueError, match="at least one stat"):
        _thresholds({"min_points": None})


def test_game_where_applies_inclusive_date_and_stat_floors():
    values = {
        "start_date": "2020-01-01",
        "end_date": "2024-12-31",
        "start_season": None,
        "end_season": None,
    }
    where, params = _game_where(values, {"points": 40.0, "blocks": 5.0}, None)
    assert "event_date >= ?" in where
    assert "event_date <= ?" in where
    assert "pts >= ?" in where
    assert "blk >= ?" in where
    assert params[-2:] == [40.0, 5.0]


def test_season_where_excludes_stat_floors_before_aggregation():
    values = {"start_date": None, "end_date": None, "start_season": "2020-21", "end_season": None}
    where, params = _game_where(values, {"points": 25.0}, None, include_stats=False)
    assert "pts >= ?" not in where
    assert "season >= ?" in where
    assert params == ["2020-21"]
