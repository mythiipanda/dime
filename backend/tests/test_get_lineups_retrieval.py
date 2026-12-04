import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import shared.tools.team as team_pkg
from shared.tools.team import get_lineups

SEASON = "2024-25"
TEAM_ID = 1610612737


def _row(index, minutes, *, gid=None, name=None, ratings=True):
    row = {
        "GROUP_ID": gid or f"1-2-3-4-{100 + index}",
        "GROUP_NAME": name or f"unit-{index}",
        "TEAM_ID": TEAM_ID,
        "GP": 20,
        "MIN": minutes,
        "PTS": 220.0,
        "PLUS_MINUS": 4.0,
    }
    if ratings:
        row.update({
            "OFF_RATING": 112.0,
            "DEF_RATING": 104.0,
            "NET_RATING": 8.0,
        })
    return row


def _install_warehouse(monkeypatch, rows, limits):
    def fake_warehouse(*args, **kwargs):
        limit = kwargs.get("limit", 25)
        limits.append(limit)
        return list(rows[:limit]), {"source": "test"}

    monkeypatch.setattr(team_pkg, "_warehouse_or_live", fake_warehouse)
    monkeypatch.setattr(team_pkg, "clamp_season", lambda season: season)
    monkeypatch.setattr(team_pkg, "_competitive_lineup_nets", lambda *args: None)
    monkeypatch.setattr(
        team_pkg,
        "_merge_official_lineup_ratings",
        lambda rows, *args: (list(rows), {}),
    )


def test_get_lineups_retrieves_complete_cohort_before_minutes_ranking(monkeypatch):
    rows = [_row(index, 120.0 - index / 10) for index in range(320)]
    rows.append(_row(320, 500.0, name="late best"))
    rows.extend(_row(321 + offset, 90.0 - offset) for offset in range(4))
    limits = []
    hist_calls = []
    _install_warehouse(monkeypatch, rows, limits)
    monkeypatch.setattr(team_pkg, "_hist_lineup_rows", lambda *args: hist_calls.append(args) or [])

    result = get_lineups.invoke({"team_id": TEAM_ID, "season": SEASON})

    assert result["ok"] is True
    assert limits == [100_000]
    assert hist_calls == []
    assert len(result["rows"]) == len(rows)
    assert result["rows"][0]["GROUP_NAME"] == "late best"
    assert result["rows"][0]["MIN"] == 500.0


def test_get_lineups_dedupes_mixed_measure_group_ids_before_ranking(monkeypatch):
    rows = [_row(index, 120.0 - index / 10) for index in range(30)]
    shared_gid = "1-2-3-4-5"
    base = _row(100, 180.0, gid=shared_gid, name="shared base", ratings=False)
    base["MEASURE"] = "base"
    base["_fetched_at"] = "2026-01-01T00:00:00+00:00"
    advanced = _row(101, 180.0, gid=shared_gid, name="shared advanced")
    advanced["MEASURE"] = "advanced"
    advanced["_fetched_at"] = "2026-01-02T00:00:00+00:00"
    rows.extend([base, advanced])
    limits = []
    hist_calls = []
    _install_warehouse(monkeypatch, rows, limits)
    monkeypatch.setattr(team_pkg, "_hist_lineup_rows", lambda *args: hist_calls.append(args) or [])

    result = get_lineups.invoke({"team_id": TEAM_ID, "season": SEASON})

    assert result["ok"] is True
    assert limits == [100_000]
    assert hist_calls == []
    matching = [row for row in result["rows"] if row["GROUP_ID"] == shared_gid]
    assert len(matching) == 1
    assert matching[0]["GROUP_NAME"] == "shared advanced"
    assert result["rows"][0]["GROUP_ID"] == shared_gid


def test_get_lineups_prefix_missing_ratings_does_not_trigger_historical_fallback(monkeypatch):
    rows = []
    for index in range(25):
        rows.append(_row(index, 12.0 + index / 100, ratings=False))
    for index in range(25):
        rows.append(_row(index, 150.0 + index, gid=f"1-2-3-4-{100 + index}"))
    limits = []
    hist_calls = []
    _install_warehouse(monkeypatch, rows, limits)

    def hist_rows(*args):
        hist_calls.append(args)
        return [_row(999, 1.0, name="historical fallback")]

    monkeypatch.setattr(team_pkg, "_hist_lineup_rows", hist_rows)

    result = get_lineups.invoke({"team_id": TEAM_ID, "season": SEASON})

    assert result["ok"] is True
    assert limits == [100_000]
    assert hist_calls == []
    assert len(result["rows"]) == 25
    assert all(row["MIN"] >= 150.0 for row in result["rows"])
    assert all(row["GROUP_NAME"] != "historical fallback" for row in result["rows"])


def test_get_lineups_equal_minutes_use_group_id_tiebreak(monkeypatch):
    rows = [
        _row(0, 200.0, gid="9-8-7-6-5", name="tie high"),
        _row(1, 200.0, gid="1-2-3-4-5", name="tie low"),
        _row(2, 250.0, gid="5-5-5-5-5", name="minute leader"),
    ]
    limits = []
    _install_warehouse(monkeypatch, rows, limits)
    monkeypatch.setattr(team_pkg, "_hist_lineup_rows", lambda *args: [])

    result = get_lineups.invoke({"team_id": TEAM_ID, "season": SEASON})

    assert result["ok"] is True
    assert [row["GROUP_NAME"] for row in result["rows"]] == [
        "minute leader",
        "tie low",
        "tie high",
    ]
