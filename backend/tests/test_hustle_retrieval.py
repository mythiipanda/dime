import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import shared.tools.league as league_pkg
from shared.tools.league import get_hustle
from shared.tools.league.ratings import _HUSTLE_COHORT_LIMIT

SEASON = "2024-25"


def _player_rows(count):
    return [
        {
            "PLAYER_NAME": f"PLAYER {index:02d}",
            "TEAM_ABBREVIATION": "ABC",
            "CONTESTED_SHOTS": 100 + index,
            "DEFLECTIONS": 20 + index,
        }
        for index in range(count)
    ]


def _team_rows(count):
    return [
        {
            "TEAM_NAME": f"TEAM {index:02d}",
            "CONTESTED_SHOTS": 200 + index,
            "DEFLECTIONS": 30 + index,
        }
        for index in range(count)
    ]


def _install_limit_aware_retrieval(monkeypatch, rows, meta=None):
    limits = []

    def fake_warehouse(*args, **kwargs):
        limit = kwargs.get("limit", 25)
        limits.append(limit)
        base_meta = {"source": "fixture", "rows": len(rows)}
        if meta:
            base_meta.update(meta)
        return list(rows[:limit]), base_meta

    monkeypatch.setattr(league_pkg, "_warehouse_or_live", fake_warehouse)
    return limits


def test_player_cohort_retrieved_before_display_cap(monkeypatch):
    limits = _install_limit_aware_retrieval(monkeypatch, _player_rows(40))

    out = get_hustle.invoke({"scope": "player", "season": SEASON})

    assert out["ok"] is True
    assert limits and limits[0] == _HUSTLE_COHORT_LIMIT
    assert len(out["rows"]) == 25
    assert out["meta"]["total_rows"] == 40
    assert out["meta"]["capped"] is True
    assert "silver_hustle_player" in out["meta"]["truncation_note"]


def test_measured_player_cohort_passes_through_before_display_cap(monkeypatch):
    _install_limit_aware_retrieval(monkeypatch, _player_rows(1162))

    out = get_hustle.invoke({"scope": "player", "season": SEASON})

    assert out["ok"] is True
    assert len(out["rows"]) == 25
    assert out["meta"]["rows"] == 1162
    assert out["meta"]["total_rows"] == 1162
    assert out["meta"]["capped"] is True
    assert "showing 25 of 1162 rows" in out["meta"]["truncation_note"]
    assert "silver_hustle_player" in out["meta"]["truncation_note"]


def test_over_bound_cohort_fails_instead_of_silent_pretruncation(monkeypatch):
    _install_limit_aware_retrieval(
        monkeypatch, _player_rows(_HUSTLE_COHORT_LIMIT + 1))

    out = get_hustle.invoke({"scope": "player", "season": SEASON})

    assert out["ok"] is False
    assert out["rows"] == []
    assert out["meta"]["rows"] == _HUSTLE_COHORT_LIMIT + 1
    assert out["meta"]["retrieval_limit"] == _HUSTLE_COHORT_LIMIT
    assert out["meta"]["retrieval_truncated"] is True
    assert "refusing to display a partial unordered cohort" in out["error"]
    assert "sql_exec" in out["error"]


def test_team_scope_uses_same_cohort_retrieval_and_cap_metadata(monkeypatch):
    limits = _install_limit_aware_retrieval(monkeypatch, _team_rows(30))

    out = get_hustle.invoke({"scope": "team", "season": SEASON})

    assert out["ok"] is True
    assert limits and limits[0] == _HUSTLE_COHORT_LIMIT
    assert len(out["rows"]) == 25
    assert out["meta"]["total_rows"] == 30
    assert out["meta"]["capped"] is True
    assert "silver_hustle_team" in out["meta"]["truncation_note"]


def test_empty_static_season_miss_surfaces_retrieval_error(monkeypatch):
    detail = (
        "no seeded rows for silver_hustle_player (2024-25); season complete, "
        "live refetch disabled"
    )
    _install_limit_aware_retrieval(
        monkeypatch,
        [],
        {"source": "warehouse", "static_season": True, "error": detail},
    )

    out = get_hustle.invoke({"scope": "player", "season": SEASON})

    assert out["ok"] is False
    assert out["rows"] == []
    assert out["meta"]["error"] == detail
    assert out["meta"]["static_season"] is True
    assert out["error"] == detail
