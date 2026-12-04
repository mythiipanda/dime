import math
import sys

import pytest

import backend.shared.tools.league.clutch as clutch_module
from backend.shared.tools.league.clutch import _clutch_league_board, get_clutch


def _row(name, fga, fta, pts):
    return {"PLAYER_NAME": name, "PLAYER_ID": 1, "TEAM_ABBREVIATION": "BOS",
            "GP": 20, "FGA": fga, "FTA": fta, "PTS": pts}


def _current_table_rows(high_index=None):
    rows = []
    for idx in range(605):
        pts = 5 + (idx % 7)
        if idx == high_index:
            pts = 999
        rows.append({"PLAYER_NAME": f"Player {idx}", "PLAYER_ID": 1000 + idx,
                     "TEAM_ABBREVIATION": "BOS", "GP": 20, "W": 1, "L": 0,
                     "PTS": pts, "FG_PCT": 0.5, "FG3_PCT": 0.4,
                     "PLUS_MINUS": 1})
    return rows


def _install_current_table_pool(monkeypatch, source_rows):
    monkeypatch.setattr(clutch_module, "_CLUTCH_PBP_LAST", 2025)
    pkg = sys.modules[clutch_module.__package__]
    calls = {}

    def limit_aware_warehouse(table, where, params, fetch, season, **kwargs):
        calls["limit"] = kwargs["limit"]
        return source_rows[:calls["limit"]], {"source": "test"}

    monkeypatch.setattr(pkg, "_warehouse_or_live", limit_aware_warehouse)
    return calls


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


class TestClutchCurrentTablePool:

    def test_exact_player_filter_reads_complete_pool(self, monkeypatch):
        source_rows = _current_table_rows()
        source_rows[600]["PLAYER_NAME"] = "Target Player"
        calls = _install_current_table_pool(monkeypatch, source_rows)
        out = get_clutch.invoke({"scope": "player", "season": "2025-26",
                                 "player": "Target Player"})
        assert out["ok"] is True
        assert "Target Player" in {row["PLAYER_NAME"] for row in out["rows"]}
        assert calls["limit"] >= len(source_rows)

    def test_pts_ordering_uses_complete_pool_before_display_cap(self, monkeypatch):
        source_rows = _current_table_rows(high_index=600)
        _install_current_table_pool(monkeypatch, source_rows)
        out = get_clutch.invoke({"scope": "player", "season": "2025-26"})
        assert out["ok"] is True
        assert out["rows"][0]["PLAYER_NAME"] == "Player 600"
        assert out["meta"]["total_rows"] == len(source_rows)
        assert len(out["rows"]) == 30
        assert out["row_count"] == 30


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
