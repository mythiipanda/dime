import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import shared.tools.player as player_pkg
from shared.tools.player.on_off_wowy import get_on_off


def test_get_on_off_reads_complete_profile_past_default_cap(monkeypatch):
    source_rows = [
        {"Stat": f"Fixture split {idx}", "On": str(100 + idx), "Off": "99.0", "On-Off": "+1.0"}
        for idx in range(30)
    ]
    source_rows.append({"Stat": "Pts per 100 Possessions", "On": "118.2", "Off": "104.6", "On-Off": "+13.6"})
    calls = {}

    def limit_aware_warehouse(table, where, params, fetch, season, **kwargs):
        calls["limit"] = kwargs.get("limit", 25)
        return source_rows[:calls["limit"]], {"source": "test", "rows": len(source_rows), "cached": True}

    monkeypatch.setattr(player_pkg, "_warehouse_or_live", limit_aware_warehouse)
    result = get_on_off.invoke({"player_id": 203999, "team_id": 1610612743, "season": "2025-26"})

    assert result["ok"] is True
    assert calls["limit"] != 25
    assert calls["limit"] >= 500
    assert len(result["rows"]) == len(source_rows)
    assert "Pts per 100 Possessions" in {row["Stat"] for row in result["rows"]}
