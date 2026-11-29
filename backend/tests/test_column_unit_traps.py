import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league.sql_schema import _column_semantics

PER_GAME_MIN_TABLES = [
    "silver_advanced", "silver_hist_player_seasons", "silver_hist_hustle",
]
TOTAL_MIN_TABLES = [
    "silver_leaders_pts", "silver_leaders_reb", "silver_clutch",
    "silver_hist_gamelogs", "silver_hist_lineups", "silver_hist_team_seasons",
]


def test_min_units_diverge_per_table_and_are_annotated():
    for table in PER_GAME_MIN_TABLES:
        unit, note = _column_semantics(table, "MIN")
        assert "per_game" in unit, f"{table}.MIN should be annotated per-game, got {unit!r}"
        assert "GP" in note or "multiply" in note.lower()
    for table in TOTAL_MIN_TABLES:
        unit, note = _column_semantics(table, "MIN")
        assert "total" in unit, f"{table}.MIN should be annotated total minutes, got {unit!r}"


def test_ts_pct_scale_divergence_is_explicit():
    unit_cent, note_cent = _column_semantics("silver_hist_player_seasons", "ts_pct")
    assert "0-100" in note_cent or "cent" in unit_cent or "percentage" in unit_cent, \
        f"hist_player_seasons ts_pct is 0-100 scale, got {unit_cent!r}/{note_cent!r}"
    unit_frac, note_frac = _column_semantics("silver_hist_team_seasons", "ts_pct")
    assert "0-1" in note_frac or "frac" in unit_frac, \
        f"hist_team_seasons ts_pct is 0-1 scale, got {unit_frac!r}/{note_frac!r}"
    assert unit_cent != unit_frac or note_cent != note_frac


def test_pct_default_does_not_lie_on_cent_tables():
    unit, note = _column_semantics("silver_hist_lineups", "ts_pct")
    assert "0-1" not in note or "0-100" in note, \
        f"hist_lineups ts_pct must not be labeled fraction 0-1: {note!r}"


def test_season_representation_is_annotated():
    unit, note = _column_semantics("silver_cap_history", "season")
    assert "end" in note.lower() and "year" in note.lower(), \
        f"cap_history season is end-year int, got {note!r}"
    unit2, note2 = _column_semantics("silver_hist_player_seasons", "season")
    assert "end" in note2.lower() or "integer" in note2.lower(), \
        f"hist_player_seasons season is end-year int, got {note2!r}"
