import sys
from pathlib import Path

import polars as pl
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.boxscore_ext import dedupe_view_rows, join_views

EX = dict(max_examples=20, deadline=None, derandomize=True)


def ext_frame(rows):
    return pl.DataFrame({
        "GAME_ID": [r[0] for r in rows],
        "PLAYER_ID": [r[1] for r in rows],
        "MINUTES": [r[2] for r in rows],
        "ADV_RATING": [r[3] for r in rows],
    })


@given(st.integers(min_value=1, max_value=40),
       st.integers(min_value=1, max_value=40))
@settings(**EX)
def test_shell_real_pairs_collapse_to_real(real_min, shell_first):
    rows = [
        ("g1", 1, "", 0.0),
        ("g1", 1, f"{real_min}:00", 111.1),
    ]
    if not shell_first % 2:
        rows.reverse()
    out = dedupe_view_rows(ext_frame(rows))
    assert out.height == 1
    assert out["MINUTES"].to_list() == [f"{real_min}:00"]
    assert out["ADV_RATING"].to_list() == [111.1]


@given(st.integers(min_value=2, max_value=12))
@settings(**EX)
def test_clean_rows_pass_through_untouched(n):
    rows = [("g1", pid, "20:00", 100.0 + pid) for pid in range(1, n + 1)]
    out = dedupe_view_rows(ext_frame(rows))
    assert out.height == n


def test_join_never_multiplies_keys():
    frames = {
        "advanced": ext_frame([("g1", 1, "", 0.0), ("g1", 1, "44:00", 111.1)]),
        "scoring": pl.DataFrame({
            "GAME_ID": ["g1", "g1"], "PLAYER_ID": [1, 1],
            "SCORE_PTS": [0, 30],
        }),
    }
    joined = join_views(frames)
    assert joined.height == 1
    assert not joined.select(["GAME_ID", "PLAYER_ID"]).is_duplicated().any()
    assert joined["MINUTES"].to_list() == ["44:00"]


def test_join_keys_unique_under_mixed_duplication():
    frames = {
        "advanced": ext_frame([
            ("g1", 1, "", 0.0), ("g1", 1, "44:00", 111.1),
            ("g1", 2, "30:00", 100.0), ("g1", 2, "30:00", 100.0),
        ]),
        "misc": pl.DataFrame({
            "GAME_ID": ["g1", "g1", "g1"], "PLAYER_ID": [1, 1, 2],
            "MISC_BLKA": [0, 2, 1],
        }),
        "usage": pl.DataFrame({
            "GAME_ID": ["g1", "g1"], "PLAYER_ID": [1, 2],
            "USG_PCT": [0.186, 0.21],
        }),
    }
    joined = join_views(frames)
    assert joined.height == 2
    assert not joined.select(["GAME_ID", "PLAYER_ID"]).is_duplicated().any()
