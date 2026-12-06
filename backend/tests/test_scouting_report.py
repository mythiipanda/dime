import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools import team as team_mod


def test_scouting_report_requests_complete_game_cohort(monkeypatch):
    games = [
        {
            "Game_ID": f"002240{index:05d}",
            "Team_ID": 2,
            "_season": "2024-25",
            "WL": "W" if index < 25 else "L",
            "PTS": 110,
        }
        for index in range(30)
    ]
    calls = []

    def fake_wol(table, where, params, fetch, season, **kw):
        if table == "silver_team_games":
            calls.append(kw)
            limit = kw.get("limit", 25)
            return list(games[:limit]), {"rows": len(games), "cached": True}
        return [], {}

    monkeypatch.setattr(team_mod, "_warehouse_or_live", fake_wol)
    monkeypatch.setattr(team_mod, "coerce_team_id", lambda v: 2)
    out = team_mod.get_scouting_report.invoke({"team_id": "BOS", "season": "2024-25"})

    assert calls[0].get("limit", 25) >= 100
    assert out["rows"]["record"] == "25-5"
    assert out["rows"]["games_sample"] == 30
