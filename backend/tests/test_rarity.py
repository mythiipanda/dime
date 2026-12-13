import pytest


from shared.tools.rarity import (
    OUTPUT_COLUMNS,
    SEASON_OUTPUT_COLUMNS,
    _game_where,
    _scope_clause,
    _season_label,
    _thresholds,
    get_rarity_events,
)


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


def test_game_mode_returns_real_boxscore_rows_with_declared_columns():
    result = get_rarity_events.invoke({
        "mode": "game", "min_points": 40, "min_blocks": 5,
        "start_season": "2022-23", "end_season": "2022-23",
    })
    assert result["ok"] is True, result.get("error")
    assert result["columns"] == OUTPUT_COLUMNS
    assert len(result["rows"]) == 1
    row = result["rows"][0]
    assert row["player"] == "Joel Embiid"
    assert row["game_id"] == "0022200195"
    assert row["season_type"] == "regular-season"
    assert row["minutes"] == "36:41"
    assert row["pts"] == 59
    assert row["blk"] == 7
    assert result["meta"]["complete"] is True
    assert result["meta"]["total_matches"] == 1


def test_playoff_scope_returns_only_playoff_game_ids():
    result = get_rarity_events.invoke({
        "mode": "game", "min_points": 40, "min_rebounds": 10,
        "start_season": "2022-23", "end_season": "2022-23",
        "season_type": "playoffs",
    })
    assert result["ok"] is True, result.get("error")
    assert len(result["rows"]) == 5
    assert {row["season_type"] for row in result["rows"]} == {"playoffs"}
    assert all(row["game_id"].startswith("004") for row in result["rows"])
    assert {row["player"] for row in result["rows"]} >= {"Nikola Jokić", "Jayson Tatum", "Anthony Davis", "LeBron James"}


def test_season_mode_averages_played_games_not_blank_minute_rows():
    result = get_rarity_events.invoke({
        "mode": "season", "min_points": 25, "min_rebounds": 10,
        "start_season": "2022-23", "end_season": "2022-23", "min_games": 20,
    })
    assert result["ok"] is True, result.get("error")
    assert result["columns"] == SEASON_OUTPUT_COLUMNS
    rows = {row["player"]: row for row in result["rows"]}
    assert set(rows) == {"Anthony Davis", "Giannis Antetokounmpo", "Joel Embiid"}
    assert rows["Joel Embiid"]["gp"] == 66
    assert rows["Joel Embiid"]["pts"] == pytest.approx(33.07575757575758)
    assert rows["Joel Embiid"]["reb"] == pytest.approx(10.151515151515152)


def test_max_events_errors_without_partial_rows():
    result = get_rarity_events.invoke({
        "mode": "game", "min_points": 20,
        "start_season": "2022-23", "end_season": "2022-23", "max_events": 10,
    })
    assert result["ok"] is False
    assert result["rows"] == []
    assert "above max_events=10" in result["error"]
    assert result["meta"]["total_matches"] > 10
    assert result["meta"]["complete"] is False


def test_rankings_wrapper_preserves_rarity_rows_meta_and_columns():
    from analyst.tools import rankings

    tool = rankings.register()["get_rarity_events"]
    result = tool.invoke({
        "mode": "game", "min_points": 40, "min_blocks": 5,
        "start_season": "2022-23", "end_season": "2022-23",
    })
    assert result["ok"] is True, result.get("error")
    assert result["columns"] == OUTPUT_COLUMNS
    assert len(result["rows"]) == 1
    assert result["rows"][0]["date"] == "2022-11-13"
    assert result["rows"][0]["pts"] == 59
    assert result["meta"]["thresholds"] == {"points": 40.0, "blocks": 5.0}
    assert result["meta"]["complete"] is True
