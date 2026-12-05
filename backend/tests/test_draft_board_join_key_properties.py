import sys
from pathlib import Path

import duckdb
import pytest
from hypothesis import assume, given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.direct_data import _draft_board

BOARD_COLUMNS = (
    ("ORDER", "INTEGER"),
    ("PLAYER_NAME", "VARCHAR"),
    ("POSITION", "VARCHAR"),
    ("SCHOOL", "VARCHAR"),
    ("PLAYER_SLUG", "VARCHAR"),
    ("TEAM_ABBREVIATION", "VARCHAR"),
    ("HEIGHT", "VARCHAR"),
    ("WEIGHT_LBS", "INTEGER"),
    ("CLASS_YEAR", "VARCHAR"),
    ("AGE", "DOUBLE"),
    ("BOARD", "VARCHAR"),
    ("_source", "VARCHAR"),
    ("_season", "VARCHAR"),
    ("_fetched_at", "VARCHAR"),
)
STATS_COLUMNS = (
    ("PLAYER_NAME", "VARCHAR"),
    ("TEAM", "VARCHAR"),
    ("GP", "DOUBLE"),
    ("PTS", "DOUBLE"),
    ("REB", "DOUBLE"),
    ("AST", "DOUBLE"),
    ("TS_PCT", "DOUBLE"),
    ("USG", "DOUBLE"),
    ("_source", "VARCHAR"),
    ("_season", "VARCHAR"),
    ("_fetched_at", "VARCHAR"),
)


def _create_table(con, table, columns):
    column_sql = ", ".join(f'"{name}" {kind}' for name, kind in columns)
    con.execute(f"CREATE TABLE {table} ({column_sql})")


def _insert_rows(con, table, columns, rows):
    names = ", ".join(f'"{name}"' for name, _ in columns)
    placeholders = ", ".join("?" for _ in columns)
    for row in rows:
        values = [row.get(name) for name, _ in columns]
        con.execute(f"INSERT INTO {table} ({names}) VALUES ({placeholders})", values)


def _fixture_con(board_rows, stats_rows, board_key=True, stats_key=True, include_stats=True):
    con = duckdb.connect(":memory:")
    board_columns = BOARD_COLUMNS + (("PLAYER_KEY", "VARCHAR"),) if board_key else BOARD_COLUMNS
    stats_columns = STATS_COLUMNS + (("PLAYER_KEY", "VARCHAR"),) if stats_key else STATS_COLUMNS
    _create_table(con, "silver_draft_boards", board_columns)
    _insert_rows(con, "silver_draft_boards", board_columns, board_rows)
    if include_stats:
        _create_table(con, "silver_prospect_stats", stats_columns)
        _insert_rows(con, "silver_prospect_stats", stats_columns, stats_rows)
    return con


def _board_row(order, name, school, key=None, slug=None):
    return {
        "ORDER": order,
        "PLAYER_NAME": name,
        "POSITION": "SF",
        "SCHOOL": school,
        "PLAYER_SLUG": slug or f"prospect-{order}",
        "TEAM_ABBREVIATION": "",
        "HEIGHT": "6'8\"",
        "WEIGHT_LBS": 210,
        "CLASS_YEAR": "Freshman",
        "AGE": 19.0,
        "BOARD": "big_board",
        "_source": "test",
        "_season": "2027",
        "_fetched_at": "2026-12-01",
        "PLAYER_KEY": key,
    }


def _stats_row(name, team, key=None, gp=8.0, pts=18.0):
    return {
        "PLAYER_NAME": name,
        "TEAM": team,
        "GP": gp,
        "PTS": pts,
        "REB": 5.0,
        "AST": 2.0,
        "TS_PCT": 0.58,
        "USG": 24.0,
        "_source": "test",
        "_season": "2027",
        "_fetched_at": "2026-12-01",
        "PLAYER_KEY": key,
    }


def _result(board_rows, stats_rows=(), board_key=True, stats_key=True, include_stats=True):
    con = _fixture_con(board_rows, stats_rows, board_key=board_key, stats_key=stats_key,
                       include_stats=include_stats)
    try:
        tables = {row[0] for row in con.execute("SHOW TABLES").fetchall()}
        return _draft_board(con, tables, "2027")
    finally:
        con.close()


name_part = st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=2, max_size=12)
suffixes = st.sampled_from(["", " Jr.", " Jr", ", Jr.", " II", " III", " Sr.", " IV"])


@given(first=name_part, last=name_part, board_suffix=suffixes, stats_suffix=suffixes)
@settings(max_examples=24, deadline=None)
def test_generated_display_variants_join_through_one_shared_materialized_key(first, last, board_suffix, stats_suffix):
    assume(last not in {"jr", "sr", "ii", "iii", "iv", "v"})
    base = f"{first.title()} {last.title()}"
    board_name = base + board_suffix
    stats_name = base + stats_suffix
    assume(board_name.lower() != stats_name.lower())
    shared_key = "generatedsharedentity"
    result = _result(
        [_board_row(1, board_name, "Duke", key=shared_key)],
        [_stats_row(stats_name, "Duke", key=shared_key)],
    )
    row = result["rows"][0]
    assert row["stats_available"] is True
    assert row["coverage"] == "matched"
    assert row["pts"] == 18.0
    assert result["coverage"] == {"rows": 1, "stats_matched": 1, "stats_missing": 0}


@pytest.mark.parametrize(
    "board_name,stats_name",
    [
        ("Miloš Älvaro Jovanović", "Milos Alvaro Jovanovic"),
        ("P.J. Ångström-Ünïcode", "PJ Angstrom Unicode"),
        (
            "Áleksándër Maxímílíán Constantínópoulous Van der Bérg Xavíer Théodore Rémoncourt",
            "Aleksander Maximilian Constantinopoulous Van der Berg Xavier Theodore Remoncourt",
        ),
    ],
)
def test_unicode_and_long_display_variants_join_through_materialized_keys(board_name, stats_name):
    assert board_name.lower() != stats_name.lower()
    shared_key = "unicodeentity"
    result = _result(
        [_board_row(1, board_name, "Virtual University", key=shared_key)],
        [_stats_row(stats_name, "Virtual University", key=shared_key)],
    )
    row = result["rows"][0]
    assert row["stats_available"] is True
    assert row["pts"] == 18.0


@pytest.mark.parametrize("board_has_key,stats_has_key", [(False, True), (True, False)])
def test_exact_name_fallback_when_either_key_column_is_missing(board_has_key, stats_has_key):
    name = "Miloš Älvaro Jovanović"
    result = _result(
        [_board_row(1, name, "Virtual University", key="boardentity")],
        [_stats_row(name, "Virtual University", key="statsentity")],
        board_key=board_has_key,
        stats_key=stats_has_key,
    )
    assert result["rows"][0]["stats_available"] is True
    assert result["coverage"]["stats_matched"] == 1


@pytest.mark.parametrize(
    "board_key,stats_key",
    [(None, "entitykey"), ("", "entitykey"), ("entitykey", None), ("entitykey", "")],
)
def test_exact_name_fallback_when_key_value_is_missing_on_either_side(board_key, stats_key):
    name = "Row Level Fallback"
    result = _result(
        [_board_row(1, name, "Fallback College", key=board_key)],
        [_stats_row(name, "Fallback College", key=stats_key)],
    )
    assert result["rows"][0]["stats_available"] is True
    assert result["coverage"]["stats_matched"] == 1


@pytest.mark.parametrize(
    "stats_name",
    ["Punctuation-Tester Example", "Punctuation Tester  Example"],
)
def test_exact_name_fallback_does_not_normalize_punctuation_or_spacing(stats_name):
    result = _result(
        [_board_row(1, "Punctuation Tester Example", "Fallback College", key=None)],
        [_stats_row(stats_name, "Fallback College", key=None)],
    )
    row = result["rows"][0]
    assert row["stats_available"] is False
    assert row["coverage"] == "missing_college_stats"
    assert row["pts"] is None


def test_materialized_key_candidate_wins_over_exact_name_candidate():
    result = _result(
        [_board_row(1, "Key Tester", "Key College", key="entitykey")],
        [
            _stats_row("Key Tester", "Key College", key="wrongkey", pts=4.0),
            _stats_row("Key Tester Jr.", "Key College", key="entitykey", pts=22.0),
        ],
    )
    row = result["rows"][0]
    assert row["stats_available"] is True
    assert row["pts"] == 22.0


def test_nickname_display_difference_matches_only_through_shared_key():
    result = _result(
        [
            _board_row(1, "JoJo Testerson", "Key College", key="josephtesterson"),
            _board_row(2, "JoJo Exampleson", "Other College", key="jojoexampleson"),
        ],
        [
            _stats_row("Joseph Testerson", "Key College", key="josephtesterson", pts=21.0),
            _stats_row("Joseph Exampleson", "Other College", key="joseplexampleson", pts=17.0),
        ],
    )
    first, second = result["rows"]
    assert first["stats_available"] is True
    assert first["pts"] == 21.0
    assert second["stats_available"] is False
    assert second["coverage"] == "missing_college_stats"
    assert result["coverage"] == {"rows": 2, "stats_matched": 1, "stats_missing": 1}


def test_duplicate_key_candidates_without_school_match_stay_honestly_missing():
    result = _result(
        [
            _board_row(1, "Duplicate Tester", "Kansas", key="duplicatekey"),
            _board_row(2, "Key Control", "Duke", key="controlkey"),
        ],
        [
            _stats_row("Duplicate Tester Jr.", "Oregon", key="duplicatekey", pts=30.0),
            _stats_row("Duplicate Tester II", "Houston", key="duplicatekey", pts=24.0),
            _stats_row("Key Control Jr.", "Duke", key="controlkey", pts=19.0),
        ],
    )
    duplicate, control = result["rows"]
    assert duplicate["stats_available"] is False
    assert duplicate["coverage"] == "missing_college_stats"
    assert duplicate["pts"] is None
    assert control["stats_available"] is True
    assert control["pts"] == 19.0
    assert result["coverage"] == {"rows": 2, "stats_matched": 1, "stats_missing": 1}


@given(
    gp_a=st.integers(min_value=1, max_value=35),
    gp_b=st.integers(min_value=1, max_value=35),
    ordering=st.permutations([0, 1, 2]),
)
@settings(max_examples=24, deadline=None)
def test_duplicate_key_school_resolution_uses_max_games_independent_of_row_order(gp_a, gp_b, ordering):
    candidates = [
        _stats_row("Duplicate Tester Jr.", "Kansas", key="duplicatekey", gp=float(gp_a), pts=100.0 + gp_a),
        _stats_row("Duplicate Tester II", "Kansas", key="duplicatekey", gp=float(gp_b), pts=100.0 + gp_b),
        _stats_row("Duplicate Tester Sr.", "Oregon", key="duplicatekey", gp=40.0, pts=200.0),
    ]
    result = _result(
        [_board_row(1, "Duplicate Tester", "Kansas", key="duplicatekey")],
        [candidates[index] for index in ordering],
    )
    row = result["rows"][0]
    expected_gp = float(max(gp_a, gp_b))
    assert row["stats_available"] is True
    assert row["gp"] == expected_gp
    assert row["pts"] == 100.0 + max(gp_a, gp_b)


@given(mask=st.lists(st.booleans(), min_size=1, max_size=8))
@settings(max_examples=20, deadline=None)
def test_coverage_counts_and_row_flags_track_matchability_exactly(mask):
    board_rows = [
        _board_row(index + 1, f"Coverage Prospect {index}", "Coverage College", key=f"coveragekey{index}")
        for index in range(len(mask))
    ]
    stats_rows = [
        _stats_row(f"Coverage Prospect {index}", "Coverage College", key=f"coveragekey{index}", pts=10.0 + index)
        for index, matched in enumerate(mask)
        if matched
    ]
    result = _result(board_rows, stats_rows)
    expected_matched = sum(mask)
    assert result["coverage"] == {
        "rows": len(mask),
        "stats_matched": expected_matched,
        "stats_missing": len(mask) - expected_matched,
    }
    for index, (row, matched) in enumerate(zip(result["rows"], mask)):
        assert row["stats_available"] is matched
        assert row["coverage"] == ("matched" if matched else "missing_college_stats")
        assert row["pts"] == (10.0 + index if matched else None)


def test_missing_stats_table_marks_every_row_honestly_missing():
    result = _result(
        [
            _board_row(1, "No Table One", "Coverage College", key="notableone"),
            _board_row(2, "No Table Two", "Coverage College", key="notabletwo"),
        ],
        include_stats=False,
    )
    assert result["ok"] is True
    assert result["coverage"] == {"rows": 2, "stats_matched": 0, "stats_missing": 2}
    assert all(row["stats_available"] is False for row in result["rows"])
    assert all(row["coverage"] == "missing_college_stats" for row in result["rows"])
    assert result["provenance"]["table"] == "silver_draft_boards"
