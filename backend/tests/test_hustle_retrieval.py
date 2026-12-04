import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import shared.tools.league as league_pkg
from shared.tools.league import get_hustle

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
        return list(rows[:limit]), dict(meta or {"source": "fixture"})

    monkeypatch.setattr(league_pkg, "_warehouse_or_live", fake_warehouse)
    return limits


def test_player_cohort_retrieved_before_display_cap(monkeypatch):
    limits = _install_limit_aware_retrieval(monkeypatch, _player_rows(40))

    out = get_hustle.invoke({"scope": "player", "season": SEASON})

    assert out["ok"] is True
    assert limits and limits[0] >= 1000
    assert len(out["rows"]) == 25
    assert out["meta"]["total_rows"] == 40
    assert out["meta"]["capped"] is True
    assert "silver_hustle_player" in out["meta"]["truncation_note"]


def test_team_scope_uses_same_cohort_retrieval_and_cap_metadata(monkeypatch):
    limits = _install_limit_aware_retrieval(monkeypatch, _team_rows(30))

    out = get_hustle.invoke({"scope": "team", "season": SEASON})

    assert out["ok"] is True
    assert limits and limits[0] >= 1000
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
    assert out["error"] == detail
