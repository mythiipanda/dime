import sys
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from seed_recent_market import bbref_contract_rows, merge_bbref_overlay


def _bbref(rows):
    return pl.DataFrame(rows, infer_schema_length=None)


def _hf(rows):
    base = {
        "PLAYER_ID": None, "PLAYER_OPTION": False, "TEAM_OPTION": False,
        "QUALIFYING_OFFER": False, "TWO_WAY": False, "TERMINATED": False,
        "SOURCE_PLAYER_ID": 1, "SOURCE_TEAM_ID": 1, "NOTES": None,
        "CONTRACT_SOURCE": "hf-snapshot",
    }
    return pl.DataFrame([{**base, **r} for r in rows], infer_schema_length=None)


def test_bbref_rows_carry_live_stamp_and_options():
    frame = _bbref([{
        "PLAYER_NAME": "Test Player", "TEAM": "CLE", "BREF_SLUG": "x",
        "SALARY_2026_27": 100, "OPTION_2026_27": "team",
        "SALARY_2027_28": 200, "OPTION_2027_28": "player",
    }])
    rows = bbref_contract_rows(frame, "2026-12-18")
    assert len(rows) == 1
    row = rows[0]
    assert row["SALARY"] == 100 and row["SEASON_YEAR"] == 2026
    assert row["TEAM_OPTION"] is True and row["PLAYER_OPTION"] is False
    assert row["CONTRACT_SOURCE"] == "basketball-reference contracts pages, accessed 2026-12-18"
    assert row["_season"] == "2026-27"


def test_bbref_rows_outside_the_season_window_drop():
    frame = _bbref([{
        "PLAYER_NAME": "Test Player", "TEAM": "CLE", "BREF_SLUG": "x",
        "SALARY_2031_32": 300, "OPTION_2031_32": None,
    }])
    assert bbref_contract_rows(frame, "2026-12-18") == []


def test_overlay_only_fills_gaps_and_never_revises_existing_rows():
    hf = _hf([
        {"PLAYER_NAME": "James Harden", "TEAM": "CLE", "TEAM_NAME": "Cleveland Cavaliers",
         "SALARY": 998, "SEASON_YEAR": 2026, "_season": "2026-27"},
        {"PLAYER_NAME": "James Harden", "TEAM": "CLE", "TEAM_NAME": "Cleveland Cavaliers",
         "SALARY": 997, "SEASON_YEAR": 2025, "_season": "2025-26"},
        {"PLAYER_NAME": "Two Way Guy", "TEAM": "CLE", "TEAM_NAME": "Cleveland Cavaliers",
         "SALARY": 500, "SEASON_YEAR": 2026, "_season": "2026-27", "TWO_WAY": True},
    ])
    overlay = bbref_contract_rows(_bbref([
        {"PLAYER_NAME": "James Harden", "TEAM": "CLE", "BREF_SLUG": "x",
         "SALARY_2026_27": 30647619, "OPTION_2026_27": None},
        {"PLAYER_NAME": "Khris Middleton", "TEAM": "WAS", "BREF_SLUG": "y",
         "SALARY_2026_27": 5591122, "OPTION_2026_27": None},
    ]), "2026-12-18")
    merged = merge_bbref_overlay(hf, overlay)
    rows = {(r["PLAYER_NAME"], r["SEASON_YEAR"]): r for r in merged.to_dicts()}
    assert rows[("James Harden", 2026)]["SALARY"] == 998
    assert rows[("James Harden", 2026)]["CONTRACT_SOURCE"] == "hf-snapshot"
    assert rows[("Khris Middleton", 2026)]["SALARY"] == 5591122
    assert rows[("Khris Middleton", 2026)]["CONTRACT_SOURCE"].startswith("basketball-reference")
    assert rows[("James Harden", 2025)]["SALARY"] == 997
    assert rows[("Two Way Guy", 2026)]["TWO_WAY"] is True


def test_overlay_empty_leaves_frame_untouched():
    hf = _hf([{"PLAYER_NAME": "X", "TEAM": "CLE", "TEAM_NAME": "Cleveland Cavaliers",
               "SALARY": 1, "SEASON_YEAR": 2026, "_season": "2026-27"}])
    merged = merge_bbref_overlay(hf, [])
    assert merged.height == 1


def test_overlay_skips_name_variants_when_player_id_already_covered():
    hf = _hf([{"PLAYER_NAME": "Sviatoslav Mykhailiuk", "PLAYER_ID": 1629004,
               "TEAM": "UTA", "TEAM_NAME": "Utah Jazz",
               "SALARY": 3850000, "SEASON_YEAR": 2026, "_season": "2026-27"}])
    overlay = bbref_contract_rows(_bbref([{
        "PLAYER_NAME": "Svi Mykhailiuk", "TEAM": "UTA", "BREF_SLUG": "x",
        "SALARY_2026_27": 3850000, "OPTION_2026_27": None}]), "2026-12-18")
    overlay[0]["PLAYER_ID"] = 1629004
    merged = merge_bbref_overlay(hf, overlay)
    rows = [r for r in merged.to_dicts() if r["SEASON_YEAR"] == 2026]
    assert len(rows) == 1
    assert rows[0]["CONTRACT_SOURCE"] == "hf-snapshot"
