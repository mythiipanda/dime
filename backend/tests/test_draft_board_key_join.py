import sys
from pathlib import Path

import duckdb
import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.direct_data import _draft_board


def _fixture_con(board_rows, stats_rows, with_keys=True):
    con = duckdb.connect(":memory:")
    key_col_b = ", PLAYER_KEY VARCHAR" if with_keys else ""
    key_col_s = ", PLAYER_KEY VARCHAR" if with_keys else ""
    con.execute(
        'CREATE TABLE silver_draft_boards ("ORDER" INTEGER, PLAYER_NAME VARCHAR, POSITION VARCHAR, SCHOOL VARCHAR, '
        'PLAYER_SLUG VARCHAR, TEAM_ABBREVIATION VARCHAR, HEIGHT VARCHAR, WEIGHT_LBS INTEGER, CLASS_YEAR VARCHAR, '
        f'AGE DOUBLE, BOARD VARCHAR, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR{key_col_b})')
    con.execute(
        'CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR, TEAM VARCHAR, GP DOUBLE, PTS DOUBLE, REB DOUBLE, '
        f'AST DOUBLE, TS_PCT DOUBLE, USG DOUBLE, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR{key_col_s})')
    for row in board_rows:
        con.execute(
            'INSERT INTO silver_draft_boards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?' + (',?' if with_keys else '') + ')',
            row)
    for row in stats_rows:
        con.execute(
            'INSERT INTO silver_prospect_stats VALUES (?,?,?,?,?,?,?,?,?,?,?' + (',?' if with_keys else '') + ')',
            row)
    return con


def _board_row(order, name, school, key=None, slug=None):
    return (order, name, "SF", school, slug or name.lower().replace(" ", "-"), "", "6'8\"", 210, "Freshman", 19.0,
            "big_board", "test", "2027", "2026-12-01") + ((key,) if key is not None else (None,))


def _stats_row(name, team, key=None, gp=8.0, pts=18.0):
    return (name, team, gp, pts, 5.0, 2.0, 0.58, 24.0, "test", "2027", "2026-12-01") + ((key,) if key is not None else (None,))


def _run(con):
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    return _draft_board(con, tables, "2027")


def test_suffix_punctuation_variants_match_via_player_key():
    variants = [
        ("Patrick Ngongba II", "patrickngongba", "Patrick Ngongba", "patrickngongba"),
        ("Jason Crowe Jr.", "jasoncrowe", "Jason Crowe Jr", "jasoncrowe"),
        ("Paul McNeil Jr.", "paulmcneil", "Paul McNeil, Jr.", "paulmcneil"),
    ]
    board_rows = [_board_row(i + 1, b, "Duke", key=bk) for i, (b, bk, _, _) in enumerate(variants)]
    stats_rows = [_stats_row(sn, "Duke", key=sk) for (_, _, sn, sk) in variants]
    con = _fixture_con(board_rows, stats_rows)
    result = _run(con)
    assert result["coverage"]["stats_matched"] == 3
    assert result["coverage"]["stats_missing"] == 0
    for row in result["rows"]:
        assert row["stats_available"] is True
        assert row["pts"] == 18.0
    con.close()


def test_exact_name_fallback_when_keys_absent():
    con = _fixture_con(
        [(1, "Tyran Stokes", "SF", "Kansas", "tyran-stokes", "", "6'8\"", 220, "Freshman", 19.0, "big_board", "test", "2027", "2026-12-01")],
        [("Tyran Stokes", "Kansas", 7.0, 15.1, 7.9, 1.7, 0.565, 29.0, "test", "2027", "2026-12-01")],
        with_keys=False)
    result = _run(con)
    assert result["coverage"]["stats_matched"] == 1
    assert result["rows"][0]["stats_available"] is True
    con.close()


def test_unresolvable_names_stay_honestly_missing():
    board_rows = [_board_row(1, "JoJo Tugler", "Houston", key="jojotugler")]
    stats_rows = [_stats_row("Joseph Tugler", "Houston", key="josephtugler")]
    con = _fixture_con(board_rows, stats_rows)
    result = _run(con)
    assert result["coverage"]["stats_matched"] == 0
    assert result["rows"][0]["stats_available"] is False
    assert result["rows"][0]["coverage"] == "missing_college_stats"
    con.close()


def test_multi_candidate_school_disambiguation_preserved():
    board_rows = [_board_row(1, "Chris Smith", "Kansas", key="chrissmith")]
    stats_rows = [
        _stats_row("Chris Smith", "Kansas", key="chrissmith", gp=9.0, pts=20.0),
        _stats_row("Chris Smith", "Oregon", key="chrissmith", gp=4.0, pts=3.0),
    ]
    con = _fixture_con(board_rows, stats_rows)
    result = _run(con)
    assert result["rows"][0]["pts"] == 20.0
    con.close()


@given(suffix=st.sampled_from([" Jr.", " Jr", ", Jr.", " II", " III", " Sr.", ""]))
@settings(max_examples=50, deadline=None)
def test_suffix_variant_property_any_punctuation_joins(suffix):
    base_key = "alextester"
    board_rows = [_board_row(1, "Alex Tester" + suffix, "Duke", key=base_key)]
    stats_rows = [_stats_row("Alex Tester", "Duke", key=base_key)]
    con = _fixture_con(board_rows, stats_rows)
    result = _run(con)
    assert result["rows"][0]["stats_available"] is True
    con.close()


@given(noise=st.text(alphabet="xyz", max_size=6))
@settings(max_examples=50, deadline=None)
def test_never_mismatches_distinct_players(noise):
    board_rows = [_board_row(1, "Real Player", "Duke", key="realplayer")]
    stats_rows = [_stats_row("Other Person" + noise, "Duke", key="otherperson" + noise)]
    con = _fixture_con(board_rows, stats_rows)
    result = _run(con)
    assert result["rows"][0]["stats_available"] is False
    assert result["rows"][0]["pts"] is None
    con.close()
