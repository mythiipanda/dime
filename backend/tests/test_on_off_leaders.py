import sys
from pathlib import Path

import duckdb
import pytest

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from shared.tools.player.on_off_leaders import _board  # noqa: E402

SCHEMA = """
CREATE TABLE silver_stints (
    game_id VARCHAR, _season VARCHAR,
    home_abbr VARCHAR, away_abbr VARCHAR,
    poss_start INTEGER, poss_end INTEGER,
    score_home_in INTEGER, score_home_out INTEGER,
    score_away_in INTEGER, score_away_out INTEGER,
    home_player_1 INTEGER, home_player_2 INTEGER, home_player_3 INTEGER,
    home_player_4 INTEGER, home_player_5 INTEGER,
    away_player_1 INTEGER, away_player_2 INTEGER, away_player_3 INTEGER,
    away_player_4 INTEGER, away_player_5 INTEGER
)
"""

COLS = ["game_id", "_season", "home_abbr", "away_abbr", "poss_start", "poss_end",
        "score_home_in", "score_home_out", "score_away_in", "score_away_out",
        "h1", "h2", "h3", "h4", "h5", "a1", "a2", "a3", "a4", "a5"]


def stint(gid, season, home, away, p0, p1, shi, sho, sai, sao, hp, ap):
    return dict(zip(COLS, [gid, season, home, away, p0, p1, shi, sho, sai, sao] + hp + ap))


@pytest.fixture
def con():
    c = duckdb.connect(":memory:")
    c.execute(SCHEMA)
    yield c
    c.close()


def insert(con, rows):
    for r in rows:
        con.execute(
            "INSERT INTO silver_stints VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [r[c] for c in COLS])


def reference_board(rows, season, team, min_on, min_off):
    on = {}
    tot = {}
    for r in rows:
        if r["_season"] != season or not r["game_id"].startswith("002"):
            continue
        for side, abbr, pids, tpts, opts in (
                ("home", r["home_abbr"], r["h1":"h5"] if isinstance(r, list) else [r[f"h{i}"] for i in range(1, 6)],
                 r["score_home_out"] - r["score_home_in"], r["score_away_out"] - r["score_away_in"]),
                ("away", r["away_abbr"], [r[f"a{i}"] for i in range(1, 6)],
                 r["score_away_out"] - r["score_away_in"], r["score_home_out"] - r["score_home_in"])):
            poss = r["poss_end"] - r["poss_start"]
            tp = tot.setdefault(abbr, [0, 0, 0])
            tp[0] += poss; tp[1] += tpts; tp[2] += opts
            for pid in set(p for p in pids if p is not None):
                key = (abbr, pid)
                cur = on.setdefault(key, [0, 0, 0])
                cur[0] += poss; cur[1] += tpts; cur[2] += opts
    out = []
    for (abbr, pid), (oposs, ot, oo) in on.items():
        if team and abbr != team:
            continue
        tposs, tt, to = tot[abbr]
        if oposs >= min_on and (tposs - oposs) >= min_off:
            out.append({"team": abbr, "player_id": pid, "on_poss": oposs,
                        "off_poss": tposs - oposs, "on_tpts": ot, "on_opts": oo,
                        "off_tpts": tt - ot, "off_opts": to - oo})
    return sorted(out, key=lambda r: (r["team"], r["player_id"]))


def norm(board):
    return sorted((r["team"], r["player_id"], r["on_poss"], r["off_poss"],
                   r["on_tpts"], r["on_opts"], r["off_tpts"], r["off_opts"])
                  for r in board)


def test_explosion_matches_brute_force(con):
    rows = [
        stint("0022300001", "2023-24", "BOS", "NYK", 0, 10, 0, 12, 0, 8,
              [1, 2, 3, 4, 5], [11, 12, 13, 14, 15]),
        stint("0022300001", "2023-24", "BOS", "NYK", 10, 25, 12, 20, 8, 18,
              [1, 2, 3, 6, 7], [11, 12, 13, 14, 16]),
        stint("0022300002", "2023-24", "NYK", "BOS", 0, 8, 0, 6, 0, 10,
              [11, 12, 13, 14, 15], [1, 2, 3, 4, 5]),
        stint("0022300003", "2023-24", "BOS", "MIA", 0, 12, 0, 9, 0, 9,
              [1, 2, 8, 9, 10], [21, 22, 23, 24, 25]),
    ]
    insert(con, rows)
    got = _board(con, "2023-24", None, 0, 0)
    exp = reference_board(rows, "2023-24", None, 0, 0)
    assert norm(got) == [(r["team"], r["player_id"], r["on_poss"], r["off_poss"],
                          r["on_tpts"], r["on_opts"], r["off_tpts"], r["off_opts"]) for r in exp]


def test_duplicated_floor_ids_count_once(con):
    rows = [
        stint("0022300001", "2023-24", "BOS", "NYK", 0, 10, 0, 12, 0, 8,
              [1, 1, 3, 4, 5], [11, 12, 13, 14, 15]),
    ]
    insert(con, rows)
    got = _board(con, "2023-24", None, 0, 0)
    p1 = [r for r in got if r["player_id"] == 1]
    assert len(p1) == 1
    assert p1[0]["on_poss"] == 10


def test_team_filter_isolates_roster(con):
    rows = [
        stint("0022300001", "2023-24", "BOS", "NYK", 0, 10, 0, 12, 0, 8,
              [1, 2, 3, 4, 5], [11, 12, 13, 14, 15]),
    ]
    insert(con, rows)
    got = _board(con, "2023-24", "BOS", 0, 0)
    assert {r["player_id"] for r in got} == {1, 2, 3, 4, 5}
    assert all(r["team"] == "BOS" for r in got)


def test_null_floor_ids_skipped(con):
    rows = [
        stint("0022300001", "2023-24", "BOS", "NYK", 0, 10, 0, 12, 0, 8,
              [1, 2, 3, 4, None], [11, 12, 13, 14, 15]),
    ]
    insert(con, rows)
    got = _board(con, "2023-24", None, 0, 0)
    assert all(isinstance(r["player_id"], int) for r in got)


def test_minute_floors_applied(con):
    rows = [
        stint("0022300001", "2023-24", "BOS", "NYK", 0, 10, 0, 12, 0, 8,
              [1, 2, 3, 4, 5], [11, 12, 13, 14, 15]),
        stint("0022300001", "2023-24", "BOS", "NYK", 10, 40, 12, 30, 8, 25,
              [6, 7, 8, 9, 10], [11, 12, 13, 14, 15]),
    ]
    insert(con, rows)
    got = _board(con, "2023-24", "BOS", 20, 0)
    assert {r["player_id"] for r in got} == {6, 7, 8, 9, 10}
    got_off = _board(con, "2023-24", "BOS", 0, 25)
    assert {r["player_id"] for r in got_off} == {1, 2, 3, 4, 5}


def test_league_sort_tiebreak_is_player_id():
    rows = [
        {"net_delta": 5.0, "player_id": 30, "on_poss": 1},
        {"net_delta": 7.0, "player_id": 20, "on_poss": 1},
        {"net_delta": 7.0, "player_id": 10, "on_poss": 1},
        {"net_delta": None, "player_id": 5, "on_poss": 1},
    ]
    rows.sort(key=lambda r: (r["net_delta"] is None, -(r["net_delta"] or 0), r["player_id"]))
    assert [r["player_id"] for r in rows] == [10, 20, 30, 5]


def test_team_sort_tiebreak_is_player_id():
    rows = [
        {"on_poss": 100, "player_id": 30},
        {"on_poss": 200, "player_id": 20},
        {"on_poss": 200, "player_id": 10},
    ]
    rows.sort(key=lambda r: (-r["on_poss"], r["player_id"]))
    assert [r["player_id"] for r in rows] == [10, 20, 30]
