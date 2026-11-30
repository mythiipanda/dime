import math

import pytest

from backend.shared.tools.league.clutch import _clutch_league_board, get_clutch


def _row(name, fga, fta, pts):
    return {"PLAYER_NAME": name, "PLAYER_ID": 1, "TEAM_ABBREVIATION": "BOS",
            "GP": 20, "FGA": fga, "FTA": fta, "PTS": pts}


class TestClutchLeagueBoard:

    def test_ts_formula_canonical(self):
        board, pool = _clutch_league_board([_row("A", 60, 51, 113)], 0, 10)
        assert board[0]["TS_PCT"] == round(113 / (2 * (60 + 0.44 * 51)), 3)

    def test_cutoff_excludes_below_min_fga(self):
        rows = [_row("A", 59, 30, 100), _row("B", 60, 30, 110)]
        board, pool = _clutch_league_board(rows, 60, 10)
        assert pool == 1 and board[0]["PLAYER_NAME"] == "B"

    def test_pool_size_counts_qualifiers_not_limit(self):
        rows = [_row(f"P{i}", 70, 30, 100 + i) for i in range(15)]
        board, pool = _clutch_league_board(rows, 60, 5)
        assert pool == 15 and len(board) == 5

    def test_ordering_by_ts_desc(self):
        rows = [_row("low", 60, 20, 60), _row("high", 60, 20, 120)]
        board, _ = _clutch_league_board(rows, 0, 10)
        assert board[0]["PLAYER_NAME"] == "high"

    def test_ties_broken_by_fga(self):
        rows = [_row("fewer", 60, 0, 60), _row("more", 80, 0, 80)]
        board, _ = _clutch_league_board(rows, 0, 10)
        assert board[0]["PLAYER_NAME"] == "more"
        assert board[0]["TS_PCT"] == board[1]["TS_PCT"]

    def test_zero_denom_no_crash(self):
        board, _ = _clutch_league_board([_row("A", 5, 0, 0)], 0, 10)
        assert board[0]["TS_PCT"] == 0.0

    def test_malformed_rows_skipped(self):
        rows = [{"PLAYER_NAME": "bad", "FGA": "xyzzy"}, _row("good", 60, 20, 100)]
        board, pool = _clutch_league_board(rows, 0, 10)
        assert pool == 1

    def test_empty_input(self):
        board, pool = _clutch_league_board([], 0, 10)
        assert board == [] and pool == 0

    def test_ts_three_decimals(self):
        board, _ = _clutch_league_board([_row("A", 85, 30, 135)], 0, 10)
        assert board[0]["TS_PCT"] == 0.687


class TestClutchLeagueIntegration:

    def test_league_scope_real_warehouse(self):
        out = get_clutch.invoke({"scope": "league", "season": "2025-26",
                                 "min_fga": 60, "limit": 5})
        if not out.get("ok"):
            pytest.skip("warehouse unavailable in this environment")
        assert out["pool_size"] == 21
        top = out["rows"][0]
        assert top["PLAYER_NAME"] == "Anthony Edwards"
        assert top["TS_PCT"] == 0.687
        assert out["meta"]["ts_definition"] == "PTS / (2 * (FGA + 0.44 * FTA))"
        assert out["meta"]["tie_break"] == "higher FGA ranks first"

    def test_player_scope_unaffected(self):
        out = get_clutch.invoke({"scope": "player", "season": "2025-26"})
        assert "tool" in out
