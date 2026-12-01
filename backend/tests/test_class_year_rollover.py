import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools._core import current_class_year


def test_class_year_derives_from_live_season():
    import datetime as dt
    assert current_class_year(dt.date(2026, 12, 1)) == "2027"
    assert current_class_year(dt.date(2027, 3, 15)) == "2027"
    assert current_class_year(dt.date(2027, 8, 1)) == "2028"
    assert current_class_year(dt.date(2028, 1, 1)) == "2028"


def test_class_year_none_safety(monkeypatch):
    monkeypatch.setattr("shared.tools._core.current_season", lambda today=None: None)
    assert current_class_year() is None
