import sys
from pathlib import Path

from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.draft_picks import _parse

TRICODES = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET",
            "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN",
            "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS",
            "TOR", "UTA", "WAS"]
ALIASES = ["GS", "SA", "NO", "NY", "UTAH", "WSH"]
STATUSES = ["own", "traded", "swap", "forfeited", ""]


@st.composite
def payloads(draw):
    teams = []
    for _ in range(draw(st.integers(min_value=1, max_value=4))):
        picks = []
        for _ in range(draw(st.integers(min_value=1, max_value=5))):
            status = draw(st.sampled_from(STATUSES))
            if status == "own":
                holders = []
            elif status == "forfeited":
                holders = draw(st.sampled_from([[], ["NBA"]]))
            else:
                holders = draw(st.lists(
                    st.sampled_from(TRICODES + ALIASES), max_size=3))
            picks.append({
                "draft_year": draw(st.integers(min_value=2027, max_value=2033)),
                "round": draw(st.integers(min_value=1, max_value=2)),
                "status": status,
                "held_by": holders,
                "protection": None,
                "pooled": draw(st.booleans()),
                "conditional": draw(st.booleans()),
                "summary": "",
            })
        teams.append({"team": draw(st.sampled_from(TRICODES + ALIASES)),
                      "picks": picks})
    return {"last_edited": "2026-10-03T00:00:00+00:00", "teams": teams}


@settings(max_examples=200)
@given(payloads())
def test_own_rows_always_carry_orig_team(payload):
    frame = _parse(payload)
    for row in frame.to_dicts():
        if row["STATUS"] == "own":
            assert row["HELD_BY"] == row["ORIG_TEAM"], row


@settings(max_examples=200)
@given(payloads())
def test_forfeited_rows_always_null_holder(payload):
    frame = _parse(payload)
    for row in frame.to_dicts():
        if row["STATUS"] == "forfeited":
            assert row["HELD_BY"] is None, row


@settings(max_examples=200)
@given(payloads())
def test_holder_segments_never_empty_and_nba_never_survives(payload):
    frame = _parse(payload)
    for row in frame.to_dicts():
        held = row["HELD_BY"]
        if held is None:
            continue
        segments = held.split(";")
        assert all(seg for seg in segments), row
        assert "NBA" not in segments, row


@settings(max_examples=200)
@given(payloads())
def test_aliases_never_survive_in_output(payload):
    frame = _parse(payload)
    for row in frame.to_dicts():
        assert row["ORIG_TEAM"] not in ALIASES, row
        if row["HELD_BY"]:
            for seg in row["HELD_BY"].split(";"):
                assert seg not in ALIASES, row


@settings(max_examples=200)
@given(payloads())
def test_row_count_matches_input_pick_count(payload):
    frame = _parse(payload)
    expected = sum(len(t["picks"]) for t in payload["teams"])
    assert frame.height == expected
