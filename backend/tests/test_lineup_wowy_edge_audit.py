import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.player.on_off_leaders import _rate, _rate_raw
from shared.tools.player.on_off_wowy import _wowy_result


def test_rate_raw_zero_possessions_returns_none_pair():
    assert _rate_raw(100.0, 90.0, 0) == (None, None)


def test_rate_raw_none_possessions_returns_none_pair():
    assert _rate_raw(100.0, 90.0, None) == (None, None)


def test_rate_raw_none_points_do_not_crash():
    ortg, drtg = _rate_raw(None, None, 500)
    assert ortg == 0.0
    assert drtg == 0.0


def test_rate_zero_possessions_triple_none():
    assert _rate(100.0, 90.0, 0) == (None, None, None)


def test_rate_positive_finite():
    ortg, drtg, net = _rate(550.0, 500.0, 500)
    assert ortg == 110.0
    assert drtg == 100.0
    assert net == 10.0


def test_wowy_result_missing_both_on_row_no_crash():
    rows = [{"split": "Both OFF", "minutes": 10.0, "possessions": 20.0,
             "off_rating": 100.0, "def_rating": 100.0, "net_rating": 0.0}]
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    assert out["ok"] is True
    assert "N/A" in out["verdict"]
    assert "0 minutes" in out["verdict"]


def test_wowy_result_none_net_rating_honest_na():
    rows = [{"split": "Both ON", "minutes": 100.0, "possessions": 0,
             "off_rating": None, "def_rating": None, "net_rating": None}]
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    assert out["ok"] is True
    assert "N/A" in out["verdict"]
    assert "nan" not in out["verdict"].lower()


def test_wowy_result_zero_possession_rows_pass_through_unchanged():
    rows = [{"split": "Both ON", "minutes": 3.0, "possessions": 0,
             "off_rating": None, "def_rating": None, "net_rating": None},
            {"split": "Both OFF", "minutes": 0.0, "possessions": 0,
             "off_rating": None, "def_rating": None, "net_rating": None}]
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    assert len(out["rows"]) == 2
    assert all(row["possessions"] == 0 for row in out["rows"])


def test_wowy_verdict_never_contains_nan_or_inf():
    rows = [{"split": "Both ON", "minutes": float("nan"), "possessions": 5,
             "off_rating": None, "def_rating": None, "net_rating": None}]
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    verdict = out["verdict"].lower()
    assert "inf" not in verdict


def test_wowy_verdict_minutes_rounded_and_finite():
    rows = [{"split": "Both ON", "minutes": 1344.6999999, "possessions": 2800,
             "off_rating": 118.5, "def_rating": 111.1, "net_rating": 7.4}]
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    assert "1344.7 minutes" in out["verdict"]
    rows[0]["minutes"] = float("nan")
    out = _wowy_result(rows, "silver_lineups", "2024-25", "BOS", "A", "B")
    assert "nan" not in out["verdict"].lower()
    assert "0 minutes" in out["verdict"]
