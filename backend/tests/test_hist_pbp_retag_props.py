import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from retag_hist_pbp_seasons import retag


def season_label(start):
    return f"{start}-{(start + 1) % 100:02d}"


@st.composite
def rich_pbp_rows(draw):
    count = draw(st.integers(min_value=1, max_value=12))
    rows = []
    for idx in range(count):
        yy = draw(st.integers(min_value=21, max_value=26))
        prefix = draw(st.sampled_from(["001", "002", "003", "004", "005", "006"]))
        game_id = f"{prefix}{yy:02d}{10000 + idx}"
        initial_start = draw(st.integers(min_value=2018, max_value=2028))
        initial_label = season_label(initial_start)
        initial_end_year = draw(st.one_of(st.none(), st.integers(min_value=2018, max_value=2028)))
        rows.append((
            game_id,
            draw(st.integers(min_value=1, max_value=4)),
            f"PT{draw(st.integers(min_value=0, max_value=11)):02d}M00.00S",
            idx + 1,
            5000 + idx,
            draw(st.sampled_from(["made_shot", "missed_shot", "turnover", "foul"])),
            initial_label,
            initial_end_year,
        ))
    return list(draw(st.permutations(rows)))


def write_rows(path, rows):
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_hist_pbp(game_id VARCHAR, period INTEGER, clock VARCHAR, "
        "action_number INTEGER, person_id INTEGER, event_type VARCHAR, _season VARCHAR, season INTEGER)")
    con.executemany(
        "INSERT INTO silver_hist_pbp VALUES (?,?,?,?,?,?,?,?)", rows)
    con.close()


def read_rows(path):
    con = duckdb.connect(str(path), read_only=True)
    rows = con.execute(
        "SELECT game_id, action_number, person_id, event_type, _season, season "
        "FROM silver_hist_pbp ORDER BY action_number").fetchall()
    con.close()
    return rows


@given(rows=rich_pbp_rows())
@settings(max_examples=20, deadline=None, derandomize=True)
def test_retag_aligns_every_row_to_game_id_implied_season(rows):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        write_rows(db, rows)
        out = retag(str(db))
        after = read_rows(db)
        second = retag(str(db))
    expected_mismatches = 0
    expected_season_fixes = 0
    for row in rows:
        yy = int(row[0][3:5])
        correct_start = 2000 + yy
        if row[6] != season_label(correct_start):
            expected_mismatches += 1
        if row[7] is not None and row[7] != correct_start + 1:
            expected_season_fixes += 1
    assert out["retagged"] == expected_mismatches
    assert out["season_fixed"] == expected_season_fixes
    assert out["deduped"] == 0
    assert len(after) == len(rows)
    by_person = {row[2]: row for row in after}
    for row in rows:
        yy = int(row[0][3:5])
        correct_start = 2000 + yy
        final = by_person[row[4]]
        assert final[0] == row[0]
        assert final[3] == row[5]
        assert final[4] == season_label(correct_start)
        if row[7] is None:
            assert final[5] is None
        else:
            assert final[5] == correct_start + 1
    assert second == {"retagged": 0, "deduped": 0, "season_fixed": 0}


@given(rows=rich_pbp_rows())
@settings(max_examples=12, deadline=None, derandomize=True)
def test_retagged_season_order_is_monotonic_in_game_id_order(rows):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        write_rows(db, rows)
        retag(str(db))
        after = read_rows(db)
    ordered = sorted(after, key=lambda row: (int(row[0][3:5]), row[0]))
    seasons = [row[4] for row in ordered]
    assert seasons == sorted(seasons)
    end_years = [row[5] for row in ordered if row[5] is not None]
    assert end_years == sorted(end_years)
