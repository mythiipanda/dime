import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def test_default_product_season_resolves_in_progress_season():
    from analyst.direct_data import _default_product_season
    season = _default_product_season()
    assert season == "2026-27", f"expected warehouse-current season, got {season}"


def test_product_today_defaults_to_in_progress_season():
    from analyst import direct_data
    out = direct_data.product_today.invoke({"season": ""})
    assert out.get("ok") is True
    assert out.get("meta", {}).get("season") == "2026-27"


def test_explicit_season_is_respected():
    from analyst import direct_data
    out = direct_data.product_today.invoke({"season": "2024-25"})
    assert out.get("meta", {}).get("season") == "2024-25"
