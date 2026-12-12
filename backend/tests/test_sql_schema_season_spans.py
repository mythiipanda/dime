import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared.tools.league.sql_schema import (
    _describe_warehouse_schema, _season_span, _table_seasons)


def test_season_span_formatting():
    assert _season_span(["2022-23"]) == "2022-23..2022-23 (1 season)"
    assert _season_span(["2022-23", "2023-24"]) == "2022-23..2023-24 (2 seasons)"
    assert _season_span([]) == "n/a"


def test_table_seasons_requires_season_column():
    assert _table_seasons("no_such_table", {"OTHER": {}}) == []


def test_describe_includes_season_spans(monkeypatch):
    cols = {
        "silver_boxscores": {"GAME_ID": {}, "_season": {}},
    }
    monkeypatch.setattr(
        "shared.tools.league.sql_schema._get_warehouse_season_spans",
        lambda present, columns: {"silver_boxscores": "2015-16..2026-27 (12 seasons)"},
    )
    out = _describe_warehouse_schema(cols)
    assert "[seasons: 2015-16..2026-27 (12 seasons)]" in out


def test_describe_omits_span_when_empty(monkeypatch):
    cols = {"silver_boxscores": {"GAME_ID": {}, "_season": {}}}
    monkeypatch.setattr(
        "shared.tools.league.sql_schema._get_warehouse_season_spans",
        lambda present, columns: {},
    )
    out = _describe_warehouse_schema(cols)
    assert "[seasons:" not in out
