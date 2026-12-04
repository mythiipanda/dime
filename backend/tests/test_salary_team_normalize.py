import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.salaries import TEAM_ABBR
from shared.tools._core import _STATIC_TEAMS

_CANONICAL_ABBRS = {abbr for abbr, _full, _tid in _STATIC_TEAMS}


def test_csv_codes_normalize_to_canonical_abbrs():
    assert TEAM_ABBR["BRK"] == "BKN"
    assert TEAM_ABBR["CHO"] == "CHA"
    assert TEAM_ABBR["PHO"] == "PHX"
    assert TEAM_ABBR["WSH"] == "WAS"
    for canonical in TEAM_ABBR.values():
        assert canonical in _CANONICAL_ABBRS
