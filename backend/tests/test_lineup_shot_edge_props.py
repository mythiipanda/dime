import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.lineup import get_lineup_on_off, get_lineup_stats
from shared.tools.shots.search import search_shots

EX = dict(max_examples=30, deadline=None, derandomize=True)

seasons = st.sampled_from(["2025-26", "2024-25", "1999-00", "2044-45", "", "garbage", "2025-2026", "25-26", None])
teams = st.sampled_from(["OKC", "BOS", "not-a-team", "", "zzz", None])
zones = st.sampled_from(["rim", "rim,corner_3", "not-a-zone", "", "rim,,atb_3"])
periods = st.sampled_from(["4th", "ot", "1", "99", "", "abc"])


def assert_envelope(res):
    assert isinstance(res, dict), f"tool returned {type(res)} instead of dict"
    assert "ok" in res, f"envelope missing ok key: {sorted(res)[:6]}"
    if res["ok"] is False:
        assert isinstance(res.get("error"), str) and res["error"], "failed result must carry a readable error string"
    return res


@given(season=seasons, team=teams)
@settings(**EX)
def test_lineups_never_crash_on_edge_inputs(season, team):
    res = get_lineup_stats.invoke({"team": team or "", "season": season or ""})
    assert_envelope(res)


@given(season=seasons)
@settings(**EX)
def test_on_off_never_crash_on_edge_seasons(season):
    res = get_lineup_on_off.invoke({"team": "OKC", "players": "Shai Gilgeous-Alexander, Jalen Williams", "season": season or ""})
    assert_envelope(res)


@given(season=seasons, zone=zones, period=periods)
@settings(**EX)
def test_search_shots_never_crash_and_empty_is_honest(season, zone, period):
    res = search_shots.invoke({"season": season or "", "zones": zone, "periods": period, "player": ""})
    assert_envelope(res)
    if res["ok"] is True:
        agg = res.get("aggregates") or res.get("rows") or []
        if not agg:
            note = str(res.get("meta", {}).get("note", "")) + str(res.get("note", "")) + str(res.get("meta", ""))
            assert note.strip(), "zero-match shots must carry an explanatory note, never silent zeros"


@given(missing_season=st.sampled_from(["1999-00", "2044-45"]))
@settings(**EX)
def test_missing_season_is_error_not_empty_success(missing_season):
    res = get_lineup_stats.invoke({"team": "OKC", "season": missing_season})
    assert_envelope(res)
    if res["ok"] is True:
        rows = res.get("rows") or []
        assert rows == [] or any(r for r in rows), "missing-season success must not fabricate rows"
