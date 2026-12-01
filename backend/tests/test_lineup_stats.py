
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import tools
from shared.tools.lineup import (
    _apply_sample_floor,
    _best_net_unit,
    _dedupe_lineup_rows,
    _flags,
    _ratings,
    get_lineup_stats,
)

def _units():
    return [
        {"GROUP_NAME": "starters", "poss": 420, "flags": []},
        {"GROUP_NAME": "bench mob", "poss": 120, "flags": []},
        {"GROUP_NAME": "40-min wonder", "poss": 80, "flags": []},
    ]

def test_ratings_per_100_possessions():
    r = _ratings(100.0, 100, 95.0, 100)
    assert r["OFF_RATING"] == 100.0
    assert r["DEF_RATING"] == 95.0
    assert r["NET_RATING"] == 5.0

def test_ratings_zero_possessions_no_crash():
    r = _ratings(10.0, 0, 8.0, 0)
    assert r == {"OFF_RATING": 0.0, "DEF_RATING": 0.0, "NET_RATING": 0.0}

def test_sample_floor_hides_under_100_by_default():
    visible, hidden, warning = _apply_sample_floor(_units(), 100, False)
    names = [u["GROUP_NAME"] for u in visible]
    assert names == ["starters", "bench mob"]
    assert "40-min wonder" not in names
    assert hidden == 1
    assert "1 unit(s)" in warning
    assert "include_small=True" in warning

def test_sample_floor_override_shows_with_warnings():
    visible, hidden, warning = _apply_sample_floor(_units(), 100, True)
    small = next(u for u in visible if u["GROUP_NAME"] == "40-min wonder")
    assert small["signal"] == "not-trustworthy"
    assert any("tiny-sample" in f for f in small["flags"])
    assert hidden == 1
    assert "include_small=True" not in warning

def test_sample_floor_respects_custom_threshold():
    visible, hidden, _ = _apply_sample_floor(_units(), 400, False)
    assert [u["GROUP_NAME"] for u in visible] == ["starters"]
    assert hidden == 2

def test_blowout_heavy_flagged():
    flags = _flags(200, 0.6, 100, estimated=False)
    assert any("blowout-heavy" in f for f in flags)
    assert not any("tiny-sample" in f for f in flags)

def test_tiny_sample_flagged():
    flags = _flags(40, 0.1, 100, estimated=False)
    assert any("tiny-sample" in f for f in flags)
    assert not any("blowout-heavy" in f for f in flags)

def test_estimated_flagged_when_no_play_data():
    flags = _flags(200, 0.1, 100, estimated=True)
    assert any("estimated-possessions" in f for f in flags)

def test_registered_in_tool_registry():
    assert "get_lineup_stats" in tools.TOOL_NAMES
    names = [t.name for t in tools.WAREHOUSE_TOOLS]
    assert len(names) == len(set(names))

def test_invalid_team_fails_cleanly():
    res = get_lineup_stats.invoke({"team": "Not A Real Team XYZ"})
    assert res["ok"] is False
    assert "error" in res

def test_best_net_unit_is_not_the_most_used():
    units = [
        {"GROUP_NAME": "starters", "poss": 420, "NET_RATING": 3.2},
        {"GROUP_NAME": "bench mob", "poss": 120, "NET_RATING": 12.4},
        {"GROUP_NAME": "40-min wonder", "poss": 80, "NET_RATING": 25.0},
    ]
    best = _best_net_unit(units, 100)
    assert best["GROUP_NAME"] == "bench mob"

def test_best_net_unit_tie_break_prefers_larger_sample():
    units = [
        {"GROUP_NAME": "hot streak", "poss": 150, "NET_RATING": 8.5},
        {"GROUP_NAME": "steady", "poss": 200, "NET_RATING": 8.5},
    ]
    best = _best_net_unit(units, 100)
    assert best["GROUP_NAME"] == "steady"

def test_best_net_unit_none_when_everything_under_floor():
    units = [{"GROUP_NAME": "tiny", "poss": 40, "NET_RATING": 99.0}]
    assert _best_net_unit(units, 100) is None


def test_best_net_unit_ignores_rows_without_numeric_ratings():
    units = [
        {"GROUP_NAME": "unrated", "poss": 400, "NET_RATING": None},
        {"GROUP_NAME": "measured", "poss": 120, "NET_RATING": 4.0},
    ]
    best = _best_net_unit(units, 100)
    assert best["GROUP_NAME"] == "measured"

def _fake_warehouse(rows):
    return lambda *a, **k: (rows, {"source": "test"})

def _fake_rows():
    return [
        {"GROUP_ID": "1-2-3-4-5", "GROUP_NAME": "starters", "GP": 40,
         "MIN": 210.0, "PTS": 2310.0, "PLUS_MINUS": 21.0,
         "OFF_RATING": 110.0, "DEF_RATING": 100.0, "NET_RATING": 10.0},
        {"GROUP_ID": "6-7-8-9-10", "GROUP_NAME": "bench mob", "GP": 12,
         "MIN": 60.0, "PTS": 660.0, "PLUS_MINUS": 30.0,
         "OFF_RATING": 120.0, "DEF_RATING": 102.0, "NET_RATING": 18.0},
    ]

def test_tool_marks_best_unit_not_most_used(monkeypatch):
    monkeypatch.setattr("shared.tools.lineup.coerce_team_id", lambda t: 20)
    monkeypatch.setattr("shared.tools.lineup._possession_aggs",
                        lambda *a: None)
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _fake_warehouse(_fake_rows()))
    res = get_lineup_stats.invoke({"team": "NYK"})
    assert res["ok"] is True
    assert res["best_net_unit"]["GROUP_NAME"] == "bench mob"
    assert res["best_net_unit"]["NET_RATING"] == 18.0
    flags = {r["GROUP_NAME"]: r["is_best_net_unit"] for r in res["rows"]}
    assert flags == {"starters": False, "bench mob": True}
    assert res["rows"][0]["GROUP_NAME"] == "starters"

def test_tool_best_unit_named_even_below_limit(monkeypatch):
    monkeypatch.setattr("shared.tools.lineup.coerce_team_id", lambda t: 20)
    monkeypatch.setattr("shared.tools.lineup._possession_aggs",
                        lambda *a: None)
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _fake_warehouse(_fake_rows()))
    res = get_lineup_stats.invoke({"team": "NYK", "limit": 1})
    assert res["ok"] is True
    assert [r["GROUP_NAME"] for r in res["rows"]] == ["starters"]
    assert res["best_net_unit"]["GROUP_NAME"] == "bench mob"

def _limit_aware_warehouse(rows):
    def fake(*a, **k):
        return rows[: k.get("limit", 25)], {"source": "test"}
    return fake

def _truncation_fixture_rows():
    rows = []
    for i in range(25):
        rows.append({"GROUP_ID": f"1-2-3-4-{100 + i}",
                     "GROUP_NAME": f"unit-{i}", "GP": 20,
                     "MIN": 100.0, "PTS": 210.0, "PLUS_MINUS": 5.0,
                     "OFF_RATING": 110.0, "DEF_RATING": 100.0,
                     "NET_RATING": 10.0})
    for i in range(25, 29):
        rows.append({"GROUP_ID": f"1-2-3-4-{100 + i}",
                     "GROUP_NAME": f"unit-{i}", "GP": 20,
                     "MIN": 100.0, "PTS": 210.0, "PLUS_MINUS": 6.0,
                     "OFF_RATING": 110.0, "DEF_RATING": 100.0,
                     "NET_RATING": 10.0})
    rows.append({"GROUP_ID": "1-2-3-4-999", "GROUP_NAME": "best unit",
                 "GP": 25, "MIN": 90.5, "PTS": 207.0, "PLUS_MINUS": 51.0,
                 "OFF_RATING": 130.0, "DEF_RATING": 70.0, "NET_RATING": 60.0})
    return rows

def test_best_net_unit_computed_past_warehouse_row_cap(monkeypatch):
    monkeypatch.setattr("shared.tools.lineup.coerce_team_id", lambda t: 20)
    monkeypatch.setattr("shared.tools.lineup._possession_aggs",
                        lambda *a: None)
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _limit_aware_warehouse(_truncation_fixture_rows()))
    res = get_lineup_stats.invoke({"team": "NYK"})
    assert res["ok"] is True
    assert res["best_net_unit"]["GROUP_NAME"] == "best unit"
    assert res["best_net_unit"]["NET_RATING"] > 50.0
    assert len(res["rows"]) <= 25

def _dup_rows():
    rows = []
    variants = [(7.1, "2026-09-09T18:00:00+00:00"),
                (50.0, "2026-09-09T18:00:00+00:00"),
                (30.1, "2026-09-10T18:08:33+00:00")] * 4 + [
                (50.0, "2026-09-08T18:00:00+00:00"),
                (50.0, "2026-09-10T19:00:00+00:00")]
    for i, (minutes, fetched) in enumerate(variants):
        rows.append({"GROUP_ID": "1-2-3-4-5", "GROUP_NAME": "unit-a",
                     "GP": 10, "MIN": minutes, "PTS": 100.0 + i,
                     "PLUS_MINUS": 5.0, "_fetched_at": fetched})
    for i in range(3):
        rows.append({"GROUP_ID": "6-7-8-9-10", "GROUP_NAME": "unit-b",
                     "GP": 12, "MIN": 40.0, "PTS": 90.0,
                     "PLUS_MINUS": -2.0,
                     "_fetched_at": "2026-09-10T18:08:33+00:00"})
    return rows

def test_dedupe_lineup_rows_keeps_total_min_variant():
    deduped = _dedupe_lineup_rows(_dup_rows())
    assert len(deduped) == 2
    by_name = {r["GROUP_NAME"]: r for r in deduped}
    assert by_name["unit-a"]["MIN"] == 50.0
    assert by_name["unit-a"]["_fetched_at"] == "2026-09-10T19:00:00+00:00"
    assert by_name["unit-b"]["MIN"] == 40.0

def test_dedupe_lineup_rows_empty_no_crash():
    assert _dedupe_lineup_rows([]) == []
    assert _dedupe_lineup_rows(None) == []

def test_get_lineup_stats_dedupes_before_limit(monkeypatch):
    monkeypatch.setattr("shared.tools.lineup.coerce_team_id", lambda t: 20)
    monkeypatch.setattr("shared.tools.lineup._possession_aggs", lambda *a: None)
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _limit_aware_warehouse(_dup_rows()))
    res = get_lineup_stats.invoke(
        {"team": "SAC", "min_possessions": 10, "limit": 25})
    assert res["ok"] is True
    names = [u["GROUP_NAME"] for u in res["rows"]]
    assert len(names) == len(set(names)) == 2
    assert res["meta"]["rows_before_dedupe"] == 17
    assert res["meta"]["rows_after_dedupe"] == 2

def _provenance_rows():
    return [
        {"GROUP_ID": "1-2-3-4-5", "GROUP_NAME": "measured", "GP": 40,
         "MIN": 210.0, "PTS": 2310.0, "PLUS_MINUS": 21.0},
        {"GROUP_ID": "6-7-8-9-10", "GROUP_NAME": "fallback", "GP": 12,
         "MIN": 100.0, "PTS": 220.0, "PLUS_MINUS": 20.0},
    ]

def _provenance_agg(include_fallback):
    agg = {(1, 2, 3, 4, 5): {"off_poss": 100, "def_poss": 100,
                             "pf": 120, "pa": 100, "blowout": 0}}
    if include_fallback:
        agg[(6, 7, 8, 9, 10)] = {"off_poss": 100, "def_poss": 100,
                                 "pf": 220, "pa": 200, "blowout": 0}
    return agg

def _run_provenance(monkeypatch, agg):
    monkeypatch.setattr("shared.tools.lineup._hist_lineup_rows",
                        lambda *a, **k: [])
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _fake_warehouse(_provenance_rows()))
    monkeypatch.setattr("shared.tools.lineup._merge_official_lineup_ratings",
                        lambda rows, *a: (rows, {}))
    monkeypatch.setattr("shared.tools.lineup._possession_aggs",
                        lambda *a: agg)
    return get_lineup_stats.invoke({"team": 1610612752, "season": "2024-25",
                                    "min_possessions": 100})

def _by_name(res):
    return {r["GROUP_NAME"]: r for r in res["rows"]}

def test_mixed_lineup_flags_only_fallback_estimated(monkeypatch):
    res = _run_provenance(monkeypatch, _provenance_agg(False))
    assert res["ok"] is True
    rows = _by_name(res)
    assert rows["measured"]["poss"] == 200
    assert rows["measured"]["NET_RATING"] == 20.0
    assert rows["fallback"]["poss"] == 400
    assert rows["fallback"]["NET_RATING"] is None
    assert rows["fallback"]["rating_basis"] == (
        "unavailable: no possession-level or official ratings")
    assert res["best_net_unit"]["GROUP_NAME"] == "measured"
    assert not any("estimated-possessions" in f for f in rows["measured"]["flags"])
    assert any("estimated-possessions" in f for f in rows["fallback"]["flags"])
    note = res["meta"]["data_note"]
    assert "mixed possession data" in note
    assert "omit per-100 ratings" in note
    assert "verified against gamelog" not in note

def test_all_measured_lineup_no_estimated_flag(monkeypatch):
    res = _run_provenance(monkeypatch, _provenance_agg(True))
    assert res["ok"] is True
    for r in res["rows"]:
        assert not any("estimated-possessions" in f for f in r["flags"])
    note = res["meta"]["data_note"]
    assert "play-level possession data" in note
    assert "verified against gamelog" in note
    assert "mixed possession data" not in note

def test_no_agg_lineup_all_estimated_flagged(monkeypatch):
    res = _run_provenance(monkeypatch, None)
    assert res["ok"] is True
    for r in res["rows"]:
        assert any("estimated-possessions" in f for f in r["flags"])
        assert r["OFF_RATING"] is None
        assert r["DEF_RATING"] is None
        assert r["NET_RATING"] is None
    assert res["best_net_unit"] is None
    note = res["meta"]["data_note"]
    assert "play-level data missing" in note
    assert "omit per-100 ratings" in note
    assert "verified against gamelog" not in note
    assert "mixed possession data" not in note

def test_empty_agg_lineup_all_estimated_flagged(monkeypatch):
    res = _run_provenance(monkeypatch, {})
    assert res["ok"] is True
    for r in res["rows"]:
        assert any("estimated-possessions" in f for f in r["flags"])
    note = res["meta"]["data_note"]
    assert "play-level data missing" in note
    assert "verified against gamelog" not in note
    assert "mixed possession data" not in note


def test_minute_fallback_suppresses_ratings_and_estimates_each_side(monkeypatch):
    rows = [{"GROUP_ID": "1-2-3-4-5", "GROUP_NAME": "observed unit",
             "GP": 6, "MIN": 64.726667, "PTS": 165.0, "PLUS_MINUS": 42.0}]
    monkeypatch.setattr("shared.tools.lineup._hist_lineup_rows",
                        lambda *a, **k: [])
    monkeypatch.setattr("shared.tools.lineup._warehouse_or_live",
                        _fake_warehouse(rows))
    monkeypatch.setattr("shared.tools.lineup._merge_official_lineup_ratings",
                        lambda rows, *a: (rows, {}))
    monkeypatch.setattr("shared.tools.lineup._possession_aggs",
                        lambda *a: None)
    res = get_lineup_stats.invoke({"team": "LAL", "season": "2026-27",
                                   "min_possessions": 0})
    assert res["ok"] is True
    row = res["rows"][0]
    assert row["off_poss"] == 129
    assert row["def_poss"] == 129
    assert row["poss"] == 258
    assert row["OFF_RATING"] is None
    assert row["DEF_RATING"] is None
    assert row["NET_RATING"] is None
    assert row["rating_basis"] == (
        "unavailable: no possession-level or official ratings")
    assert res["best_net_unit"] is None
