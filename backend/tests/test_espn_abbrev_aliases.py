import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources import espn


def test_nba_tricode_aliases_cover_the_six_divergent_teams():
    expected = {"NOP": "NO", "GSW": "GS", "NYK": "NY", "SAS": "SA", "UTA": "UTAH", "WAS": "WSH"}
    assert espn.NBA_TO_ESPN_ABBREV == expected


def test_alias_lookup_is_applied_before_espn_resolution(monkeypatch):
    monkeypatch.setattr(espn, "_espn_ids", {"NO": 3, "GS": 9, "NY": 18, "SA": 24, "UTAH": 26, "WSH": 27, "CLE": 5})
    assert espn.espn_team_id("NOP") == 3
    assert espn.espn_team_id("GSW") == 9
    assert espn.espn_team_id("NYK") == 18
    assert espn.espn_team_id("SAS") == 24
    assert espn.espn_team_id("UTA") == 26
    assert espn.espn_team_id("WAS") == 27


def test_aligned_tricodes_pass_through_untouched(monkeypatch):
    monkeypatch.setattr(espn, "_espn_ids", {"CLE": 5, "DEN": 7, "OKC": 25})
    assert espn.espn_team_id("CLE") == 5
    assert espn.espn_team_id("DEN") == 7
    assert espn.espn_team_id("OKC") == 25


def test_alias_keys_cover_exactly_the_mismatched_set():
    overlapping = {"NOP", "GSW", "NYK", "SAS", "UTA", "WAS"} & set(espn.NBA_TO_ESPN_ABBREV.values())
    assert not overlapping, "an alias target must never itself be an nba tricode needing aliasing"
