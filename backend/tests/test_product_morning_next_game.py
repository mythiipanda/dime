import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ESPN_MAPPED_TEAMS = ("NYK", "GSW", "SAS", "NOP", "UTA", "WAS")


def test_next_game_resolves_for_espn_mapped_teams():
    from analyst import direct_data
    today = datetime.now(timezone.utc).date().isoformat()
    resolved = 0
    for team in ESPN_MAPPED_TEAMS:
        out = direct_data.product_morning.invoke({"team": team})
        game = out.get("blocks", {}).get("next_game", {}).get("game")
        if game is None:
            continue
        resolved += 1
        assert game["date"][:10] >= today, f"{team} next game {game['date']} predates today"
        assert game["opponent"] and game["opponent"] != team
    assert resolved >= 4, f"only {resolved}/6 mapped teams resolved a next game"


def test_next_game_opponent_is_not_the_team_itself():
    from analyst import direct_data
    out = direct_data.product_morning.invoke({"team": "NYK"})
    game = out.get("blocks", {}).get("next_game", {}).get("game")
    assert game is not None, "NYK has tonight/upcoming games in the refreshed warehouse"
    assert game["opponent"] != "NYK"


def test_morning_standings_are_current_season():
    from analyst import direct_data
    out = direct_data.product_morning.invoke({"team": "NYK"})
    row = out.get("blocks", {}).get("standings", {}).get("row")
    assert row is not None
    total = int(row["wins"]) + int(row["losses"])
    assert 10 <= total <= 82, f"NYK {row['wins']}-{row['losses']} looks like a completed/historical season, not in-progress"
    opp = out.get("blocks", {}).get("opponent", {}).get("row")
    if opp is not None:
        opp_total = int(opp["wins"]) + int(opp["losses"])
        assert 10 <= opp_total <= 82
