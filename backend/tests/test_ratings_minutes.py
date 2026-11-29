import sys
sys.path.insert(0, 'backend')
from shared.tools.league.ratings import get_player_ratings


def test_minutes_floor_uses_total_minutes_not_per_game():
    r = get_player_ratings.invoke({"season": "2025-26", "limit": 10})
    assert r["rows"], "no qualifying rows — MIN column is per-game, so the floor never matches"
    total_minutes = r["rows"][0]["MINUTES"]
    assert total_minutes > 1000, f"MINUTES reads {total_minutes} — per-game value surfaced as total"


def test_mpg_is_per_game():
    r = get_player_ratings.invoke({"season": "2025-26", "limit": 10})
    for row in r["rows"]:
        assert row["MPG"] <= 48, f"MPG {row['MPG']} impossible — derived from total minutes"
