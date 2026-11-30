import math

import pytest

from backend.shared.tools.zone import zone_of, ZONE_KEYS
from backend.shared.tools.player.comps import _comps_archetype, _comps_mins
from backend.shared.tools.lineup import _ratings, _best_net_unit
from backend.shared.tools._core import sample_tier, _norm_name, clamp_scope
from backend.shared.tools.league.trade_legality import (
    _parse_json_arg,
    _iso_date,
    _strict_integer,
)


class TestZoneEdgeCases:

    def test_nan_coords_never_crash_and_stay_in_family(self):
        z = zone_of(float("nan"), float("nan"), 3)
        assert z in ("corner_3", "atb_3")
        z2 = zone_of(float("nan"), float("nan"), 2)
        assert z2 in ("rim", "short_mid", "long_mid")

    def test_inf_coords_fall_through_to_long_mid(self):
        assert zone_of(float("inf"), 0.0, 2) == "long_mid"

    def test_negative_inf_two(self):
        z = zone_of(float("-inf"), float("-inf"), 2)
        assert z in ZONE_KEYS


class TestArchetypeEdgeCases:

    def test_nan_features_rotation_player(self):
        out = _comps_archetype({"USG_PCT": float("nan"), "PTS36": float("nan")})
        assert out == "rotation player"

    def test_inf_features_not_volume_scorer(self):
        out = _comps_archetype({"USG_PCT": float("nan"), "PTS36": float("inf")})
        assert out == "rotation player"

    def test_empty_features(self):
        assert _comps_archetype({}) == "rotation player"

    def test_string_features_no_crash(self):
        out = _comps_archetype({"USG_PCT": "high", "PTS36": "many"})
        assert out == "rotation player"


class TestRatingEdgeCases:

    def test_zero_possessions_zero_ratings(self):
        out = _ratings(100.0, 0, 100.0, 0)
        assert out["OFF_RATING"] == 0.0
        assert math.isfinite(out["NET_RATING"])

    def test_negative_possessions_safe(self):
        out = _ratings(50.0, -5, 50.0, -3)
        assert all(math.isfinite(v) for v in out.values())

    def test_best_net_unit_empty(self):
        assert _best_net_unit([], 30) is None

    def test_best_net_unit_missing_keys(self):
        out = _best_net_unit([{}], 0)
        assert out == {} or out is None


class TestNormalizationEdgeCases:

    def test_sample_tier_non_finite(self):
        tier, est = sample_tier(float("inf"))
        assert tier == "small" and est == 0

    def test_sample_tier_huge_finite(self):
        tier, est = sample_tier(9e307)
        assert tier == "large"
        assert math.isfinite(est)

    def test_sample_tier_negative_huge(self):
        tier, est = sample_tier(-9e307)
        assert math.isfinite(est)

    def test_sample_tier_garbage_string(self):
        assert sample_tier("abc") == ("small", 0)

    def test_norm_name_none(self):
        assert _norm_name(None) == ""

    def test_clamp_scope_garbage(self):
        assert clamp_scope("xyzzy") == "player"
        assert clamp_scope(None) == "player"


class TestParseEdgeCases:

    def test_parse_json_invalid(self):
        out, err = _parse_json_arg("not json", "x")
        assert out is None and err

    def test_iso_date_garbage(self):
        assert _iso_date("garbage") is None
        assert _iso_date("2024-13-45") is None

    def test_strict_integer_float_string(self):
        assert _strict_integer("abc") is None

    def test_comps_mins_infinity_string(self):
        assert _comps_mins("INFINITY") is None
        assert _comps_mins("nan") is None
