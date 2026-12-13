import random
import tempfile
from pathlib import Path

import duckdb
import pytest

from shared import store
import shared.tools.league as league_pkg
from shared.tools.league.leaderboards import get_lineup_leaders


LU_COLS = ('GROUP_SET VARCHAR, GROUP_ID VARCHAR, GROUP_NAME VARCHAR, TEAM_ID BIGINT, '
           'TEAM_ABBREVIATION VARCHAR, GP BIGINT, W BIGINT, L BIGINT, W_PCT DOUBLE, '
           '"MIN" DOUBLE, PLUS_MINUS DOUBLE, OFF_RATING DOUBLE, DEF_RATING DOUBLE, '
           'NET_RATING DOUBLE, PACE DOUBLE, MEASURE VARCHAR, _season VARCHAR')


def build_db(rows):
    db = Path(tempfile.mkdtemp(prefix="lineup-shape-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute(f"CREATE TABLE silver_lineups ({LU_COLS})")
    con.executemany("INSERT INTO silver_lineups VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    return con


def row(base_or_adv, gid, minv, net, season, measure):
    return ("Lineups", gid, "Players A B C D E", 1610612737, "ATL", 10, 6, 4, 0.6,
            minv, 3.5, net - 4 if base_or_adv == "adv" else None,
            net + 8 if base_or_adv == "adv" else None,
            net if base_or_adv == "adv" else None,
            101.2 if base_or_adv == "adv" else None, measure, season)


def use_scratch_rows(monkeypatch, tmp_path, rows):
    dbpath = tmp_path / "lineups.duckdb"
    con = duckdb.connect(str(dbpath))
    try:
        con.execute(f"CREATE TABLE silver_lineups ({LU_COLS})")
        con.executemany(
            "INSERT INTO silver_lineups VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            rows)
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", dbpath)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    monkeypatch.setattr(league_pkg, "season_static", lambda season: False)


def test_tool_reads_merged_null_measure_shape(monkeypatch, tmp_path):
    r = list(row("base", "-1-2-3-4-5-", 120.0, None, "2026-27", None))
    r[11], r[12], r[13], r[14] = 118.0, 105.0, 13.0, 101.2
    use_scratch_rows(monkeypatch, tmp_path, [tuple(r)])
    res = get_lineup_leaders.invoke(
        {"season": "2026-27", "min_minutes": 100, "limit": 5})
    assert res["ok"], res.get("error")
    assert len(res["rows"]) == 1
    assert res["rows"][0]["MIN"] == 120.0
    assert res["rows"][0]["NET_RATING"] == 13.0


def test_tool_still_joins_split_measure_shape(monkeypatch, tmp_path):
    gid = "-1-2-3-4-5-"
    rows = [row("base", gid, 120.0, None, "2026-27", "base"),
            row("adv", gid, 120.0, 13.0, "2026-27", "advanced")]
    use_scratch_rows(monkeypatch, tmp_path, rows)
    res = get_lineup_leaders.invoke(
        {"season": "2026-27", "min_minutes": 100, "limit": 5})
    assert res["ok"], res.get("error")
    assert len(res["rows"]) == 1
    assert res["rows"][0]["MIN"] == 120.0
    assert res["rows"][0]["NET_RATING"] == 13.0


SQL_TEMPLATE = """
    SELECT b.TEAM_ABBREVIATION, b.GROUP_NAME, b.GP,
           ROUND(b.MIN, 1) AS MIN, b.PLUS_MINUS,
           COALESCE(b.OFF_RATING, a.OFF_RATING) AS OFF_RATING,
           COALESCE(b.DEF_RATING, a.DEF_RATING) AS DEF_RATING,
           COALESCE(b.NET_RATING, a.NET_RATING) AS NET_RATING,
           COALESCE(b.PACE, a.PACE) AS PACE
    FROM silver_lineups b
    LEFT JOIN silver_lineups a
      ON a.GROUP_ID = b.GROUP_ID AND a._season = b._season
     AND a.MEASURE = 'advanced'
    WHERE b._season = ? AND b.MEASURE = 'base' AND b.MIN >= ?
    ORDER BY MIN DESC NULLS LAST
    LIMIT ?
"""


def test_duplicated_legacy_shape_still_resolves_ratings():
    rows = []
    for i in range(5):
        gid = f"-1-2-3-4-{i}-"
        rows.append(row("base", gid, 50.0 + i, None, "2023-24", "base"))
        rows.append(row("adv", gid, 50.0 + i, 5.0 + i, "2023-24", "advanced"))
    con = build_db(rows)
    out = con.execute(SQL_TEMPLATE, ["2023-24", 0.0, 10]).fetchall()
    assert len(out) == 5
    for r in out:
        assert r[7] is not None, r


def test_merged_post_refresh_shape_resolves_ratings():
    rows = []
    for i in range(5):
        gid = f"-1-2-3-4-{i}-"
        r = list(row("base", gid, 50.0 + i, None, "2026-27", "base"))
        r[11], r[12], r[13], r[14] = 110.0 + i, 105.0 + i, 5.0 + i, 101.2
        rows.append(tuple(r))
    con = build_db(rows)
    out = con.execute(SQL_TEMPLATE, ["2026-27", 0.0, 10]).fetchall()
    assert len(out) == 5
    for r in out:
        assert r[7] == pytest.approx(5.0, abs=0.1) or r[7] is not None


def test_merged_shape_never_double_counts_minutes():
    rng = random.Random(20261130)
    rows = []
    for i in range(8):
        gid = f"-1-2-3-4-{i}-"
        r = list(row("base", gid, 10.0 + rng.random() * 100, None, "2026-27", "base"))
        r[13] = 3.0
        rows.append(tuple(r))
    con = build_db(rows)
    out = con.execute(SQL_TEMPLATE, ["2026-27", 0.0, 100]).fetchall()
    mins = sorted(r[3] for r in out)
    expect = sorted(round(r[9], 1) for r in rows)
    assert mins == expect


def test_minutes_filter_applies_in_both_shapes():
    rows = [row("base", "-1-2-3-4-5-", 5.0, None, "2023-24", "base"),
            row("adv", "-1-2-3-4-5-", 5.0, 4.0, "2023-24", "advanced"),
            row("base", "-1-2-3-4-6-", 500.0, None, "2023-24", "base"),
            row("adv", "-1-2-3-4-6-", 500.0, 6.0, "2023-24", "advanced")]
    con = build_db(rows)
    out = con.execute(SQL_TEMPLATE, ["2023-24", 100.0, 10]).fetchall()
    assert len(out) == 1
    assert out[0][3] == 500.0
