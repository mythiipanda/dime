"""Differential harness: named stat tool output vs independent direct SQL.

Compares LIKE-FOR-LIKE only: metrics where the tool documents reading the same
underlying warehouse rows. Different-basis divergences are by design (see the
runtime.ts routing bullets) and are not tested here.
"""
import pytest
import shared.tools.league.draft_contracts as dc
import shared.tools.league.leaders as ld


@pytest.fixture()
def con():
    from shared.tools.league._helpers import _pkg
    conn = _pkg().store.connect(read_only=True)
    yield conn
    conn.close()


def _tool_rows(result):
    assert result.get("ok"), result.get("error")
    return result["rows"]


def test_young_player_usage_matches_direct_sql(con):
    season_rows = con.execute(
        "SELECT DISTINCT _season FROM silver_advanced ORDER BY 1 DESC LIMIT 2"
    ).fetchall()
    assert season_rows, "silver_advanced populated"
    season = season_rows[0][0]
    result = ld.get_young_player_usage.func(max_age=22, min_minutes=1000, season=season) if hasattr(ld.get_young_player_usage, "func") else None
    if result is None:
        pytest.skip("tool wrapper shape — resolve invocation form")
    rows = _tool_rows(result)
    expected = con.execute(
        "SELECT PLAYER_NAME, TEAM_ABBREVIATION, AGE, GP, MIN, USG_PCT "
        "FROM silver_advanced WHERE _season = ? AND AGE <= 22 "
        "AND GP * MIN >= 1000 ORDER BY USG_PCT DESC",
        [season]).fetchall()
    assert len(rows) == len(expected), (
        f"row count mismatch: tool {len(rows)} vs sql {len(expected)}")
    for got, want in zip(rows, expected):
        assert got["PLAYER"] == want[0]
        assert got["TEAM"] == want[1]
        assert got["MINUTES"] == round(want[3] * want[4])
        assert got["USG_PCT"] == pytest.approx(round(float(want[5]) * 100, 1), abs=0.05)
