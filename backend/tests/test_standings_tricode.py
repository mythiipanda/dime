import sys
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.seed_current_season import with_team_tricode


def _standings_frame() -> pl.DataFrame:
    return pl.DataFrame({
        "TeamID": [1610612738, 1610612747, 1610612760],
        "TeamCity": ["Boston", "Los Angeles", "Oklahoma City"],
        "TeamName": ["Celtics", "Lakers", "Thunder"],
        "WINS": [50, 45, 55],
    })


def test_tricode_maps_every_static_team_id() -> None:
    from shared.tools._core import _STATIC_TEAMS
    frame = pl.DataFrame({
        "TeamID": [team_id for _abbr, _full, team_id in _STATIC_TEAMS],
    })
    out = with_team_tricode(frame)
    assert out["team_tricode"].null_count() == 0
    assert sorted(out["team_tricode"].to_list()) == sorted(
        abbr for abbr, _full, _tid in _STATIC_TEAMS
    )


def test_tricode_column_values() -> None:
    out = with_team_tricode(_standings_frame())
    assert out["team_tricode"].to_list() == ["BOS", "LAL", "OKC"]


def test_tricode_preserves_existing_columns() -> None:
    out = with_team_tricode(_standings_frame())
    for col in ("TeamID", "TeamCity", "TeamName", "WINS"):
        assert col in out.columns
