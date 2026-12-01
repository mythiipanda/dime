import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

import polars as pl

from shared.sources import nba_stats
from shared.sources.nba_stats import career_totals, _reset_career_cache_for_tests


class _FakeEp:
    def __init__(self, rows):
        self.career_totals_regular_season = self
        self._rows = rows

    def get_data_frame(self):
        return self._rows


def test_repeat_lookup_uses_cache(monkeypatch):
    _reset_career_cache_for_tests()
    calls = []
    import nba_api.stats.endpoints as endpoints

    class FakeCareer:
        def __init__(self, player_id, timeout):
            calls.append(player_id)
            self.career_totals_regular_season = _FakeEp(
                __import__('pandas').DataFrame({'PLAYER_ID': [player_id], 'PTS': [100]}))

    monkeypatch.setattr(endpoints, 'PlayerCareerStats', FakeCareer)
    first = career_totals(2544)
    second = career_totals(2544)
    assert len(calls) == 1
    assert first.ok and second.ok
    assert first.frame.to_dicts() == second.frame.to_dicts()


def test_failures_are_not_cached(monkeypatch):
    _reset_career_cache_for_tests()
    calls = []
    import nba_api.stats.endpoints as endpoints

    class FakeCareer:
        def __init__(self, player_id, timeout):
            calls.append(player_id)
            self.career_totals_regular_season = _FakeEp(
                __import__('pandas').DataFrame({'PLAYER_ID': [], 'PTS': []}))

    monkeypatch.setattr(endpoints, 'PlayerCareerStats', FakeCareer)
    career_totals(2544)
    after_first = len(calls)
    career_totals(2544)
    assert len(calls) > after_first


def test_distinct_players_cached_independently(monkeypatch):
    _reset_career_cache_for_tests()
    calls = []
    import nba_api.stats.endpoints as endpoints

    class FakeCareer:
        def __init__(self, player_id, timeout):
            calls.append(player_id)
            self.career_totals_regular_season = _FakeEp(
                __import__('pandas').DataFrame({'PLAYER_ID': [player_id], 'PTS': [1]}))

    monkeypatch.setattr(endpoints, 'PlayerCareerStats', FakeCareer)
    career_totals(2544)
    career_totals(201939)
    career_totals(2544)
    assert len(calls) == 2
