import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league.standings import _record_status, _slim_standings


class _Pkg:
    def __init__(self, current):
        self._current = current

    def current_season(self):
        return self._current


def _rows():
    return [{
        "TeamID": 1610612747,
        "TeamCity": "Los Angeles",
        "TeamName": "Lakers",
        "WINS": 53,
        "LOSSES": 29,
        "WinPCT": 0.646,
    }]


def test_slim_standings_labels_every_row_with_season_and_status() -> None:
    out = _slim_standings(_rows(), "2025-26", "final")
    assert out[0]["SEASON"] == "2025-26"
    assert out[0]["RECORD_STATUS"] == "final"
    assert out[0]["WINS"] == 53


def test_slim_standings_in_progress_label() -> None:
    out = _slim_standings(_rows(), "2026-27", "in_progress")
    assert out[0]["RECORD_STATUS"] == "in_progress"


def test_record_status_marks_current_season_in_progress() -> None:
    pkg = _Pkg("2026-27")
    assert _record_status(pkg, "2026-27") == "in_progress"
    assert _record_status(pkg, "2025-26") == "final"


def test_record_status_without_season_is_final() -> None:
    pkg = _Pkg("2026-27")
    assert _record_status(pkg, None) == "final"
