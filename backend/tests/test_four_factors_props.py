import sys
from pathlib import Path

import duckdb
import polars as pl
import hypothesis.strategies as st
from hypothesis import given, settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import build_team_four_factors as bf

TEAMS = [(1610612737 + i, abbr) for i, abbr in enumerate(
    ["ATL", "BOS", "CLE", "DAL", "DEN", "GSW", "LAL", "NYK"])]


def _mkdb():
    con = duckdb.connect(":memory:")
    con.execute("""
        CREATE TABLE silver_team_games (
            Team_ID BIGINT, Game_ID VARCHAR, _season VARCHAR,
            FGM BIGINT, FG3M BIGINT, FGA BIGINT, FTA BIGINT,
            TOV BIGINT, OREB BIGINT, DREB BIGINT,
            MIN BIGINT, PTS BIGINT, WL VARCHAR, MATCHUP VARCHAR,
        )
    """)
    return con


game_stat = st.fixed_dictionaries({
    "FGM": st.integers(25, 55),
    "FG3M": st.integers(5, 20),
    "FGA": st.integers(70, 110),
    "FTA": st.integers(10, 35),
    "TOV": st.integers(8, 20),
    "OREB": st.integers(5, 18),
    "DREB": st.integers(25, 45),
    "PTS": st.integers(90, 140),
})


@st.composite
def season_games(draw, n_teams=4, max_games=40):
    teams = draw(st.permutations(TEAMS).map(lambda p: list(p[:n_teams])))
    n_games = draw(st.integers(8, max_games))
    rows = []
    for gi in range(n_games):
        ia = draw(st.integers(0, n_teams - 1))
        ib = draw(st.integers(0, n_teams - 1).filter(lambda x: x != ia))
        a, b = teams[ia], teams[ib]
        pair = draw(st.tuples(game_stat, game_stat))
        gid = f"00226{gi:05d}"
        for side, (tid, abbr), (opp_tid, opp_abbr), won in (
                (0, a, b, pair[0]["PTS"] > pair[1]["PTS"]),
                (1, b, a, pair[1]["PTS"] > pair[0]["PTS"])):
            s = pair[side]
            loc = " vs. " if side == 0 else " @ "
            matchup = f"{abbr}{loc}{opp_abbr}"
            rows.append({
                "Team_ID": tid, "Game_ID": gid, "_season": "2025-26",
                "FGM": s["FGM"], "FG3M": s["FG3M"], "FGA": s["FGA"],
                "FTA": s["FTA"], "TOV": s["TOV"], "OREB": s["OREB"],
                "DREB": s["DREB"], "MIN": 240, "PTS": s["PTS"],
                "WL": "W" if won else "L", "MATCHUP": matchup,
            })
    return rows, teams


def _load(con, rows):
    for r in rows:
        con.execute(
            "INSERT INTO silver_team_games VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [r["Team_ID"], r["Game_ID"], r["_season"],
             r["FGM"], r["FG3M"], r["FGA"], r["FTA"], r["TOV"], r["OREB"],
             r["DREB"], r["MIN"], r["PTS"], r["WL"], r["MATCHUP"]])


def _run_sql(con):
    cur = con.execute(bf.SQL, ["2025-26"])
    cols = [d[0] for d in con.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


@given(data=season_games())
@settings(max_examples=80, deadline=None)
def test_join_neither_drops_nor_duplicates_team_games(data):
    rows, teams = data
    con = _mkdb()
    try:
        _load(con, rows)
        out = _run_sql(con)
    finally:
        con.close()
    by_team = {}
    for r in rows:
        by_team.setdefault(r["Team_ID"], []).append(r)
    for o in out:
        mine = by_team[o["Team_ID"]]
        assert o["GP"] == len(mine), "join dropped or duplicated team-games"
        assert o["W"] == sum(1 for r in mine if r["WL"] == "W")


@given(data=season_games())
@settings(max_examples=80, deadline=None)
def test_factor_formulas_exact(data):
    rows, teams = data
    con = _mkdb()
    try:
        _load(con, rows)
        out = _run_sql(con)
    finally:
        con.close()
    by_team = {}
    for r in rows:
        by_team.setdefault(r["Team_ID"], []).append(r)
    for o in out:
        mine = by_team[o["Team_ID"]]
        fgm = sum(r["FGM"] for r in mine)
        fg3m = sum(r["FG3M"] for r in mine)
        fga = sum(r["FGA"] for r in mine)
        fta = sum(r["FTA"] for r in mine)
        tov = sum(r["TOV"] for r in mine)
        want_efg = round((fgm + 0.5 * fg3m) / fga, 4)
        want_tov = round(tov / (fga + 0.44 * fta + tov), 4)
        want_ft = round(fta / fga, 4)
        assert abs(o["EFG_PCT"] - want_efg) <= 1.0001e-4, "efg fidelity"
        assert abs(o["TOV_PCT"] - want_tov) <= 1.0001e-4, "tov fidelity"
        assert abs(o["FT_RATE"] - want_ft) <= 1.0001e-4, "ft rate fidelity"
        games = {}
        for r in rows:
            games.setdefault(r["Game_ID"], {})[r["Team_ID"]] = r
        oreb = sum(r["OREB"] for r in mine)
        dreb = sum(r["DREB"] for r in mine)
        opp_dreb = opp_oreb = 0
        for r in mine:
            others = [t for t in games[r["Game_ID"]] if t != o["Team_ID"]]
            opp = games[r["Game_ID"]][others[0]]
            opp_dreb += opp["DREB"]
            opp_oreb += opp["OREB"]
        want_orb = round(oreb / (oreb + opp_dreb), 4)
        want_drb = round(dreb / (dreb + opp_oreb), 4)
        assert abs(o["ORB_PCT"] - want_orb) <= 1.0001e-4, "orb fidelity"
        assert abs(o["DRB_PCT"] - want_drb) <= 1.0001e-4, "drb fidelity"


@given(data=season_games())
@settings(max_examples=80, deadline=None)
def test_factor_ranges_and_league_rebound_closure(data):
    rows, teams = data
    con = _mkdb()
    try:
        _load(con, rows)
        out = _run_sql(con)
    finally:
        con.close()
    assert out
    for o in out:
        assert 0 <= o["EFG_PCT"] <= 1.5
        assert 0 <= o["TOV_PCT"] < 1
        assert 0 <= o["ORB_PCT"] <= 1
        assert 0 <= o["DRB_PCT"] <= 1
    total_oreb = sum(r["OREB"] for r in rows)
    total_dreb = sum(r["DREB"] for r in rows)
    assert total_oreb > 0 and total_dreb > 0


@given(data=season_games())
@settings(max_examples=60, deadline=None)
def test_opponent_factors_use_opponent_rows(data):
    rows, teams = data
    con = _mkdb()
    try:
        _load(con, rows)
        out = _run_sql(con)
    finally:
        con.close()
    games = {}
    for r in rows:
        games.setdefault(r["Game_ID"], {})[r["Team_ID"]] = r
    for o in out:
        opp_fgm = opp_fg3m = opp_fga = 0
        for r in rows:
            if r["Team_ID"] != o["Team_ID"]:
                continue
            others = [t for t in games[r["Game_ID"]] if t != o["Team_ID"]]
            assert len(others) == 1
            opp = games[r["Game_ID"]][others[0]]
            opp_fgm += opp["FGM"]
            opp_fg3m += opp["FG3M"]
            opp_fga += opp["FGA"]
        want = round((opp_fgm + 0.5 * opp_fg3m) / opp_fga, 4)
        assert abs(o["OPP_EFG_PCT"] - want) <= 1.0001e-4, (
            "opponent factors must come from the OTHER team in the pairing")


@given(data=season_games())
@settings(max_examples=40, deadline=None)
def test_double_write_identical_counts_zero_duplicates(data):
    rows, teams = data
    con = _mkdb()
    try:
        _load(con, rows)
        out = _run_sql(con)
        frame = pl.DataFrame(out)
        con.execute("CREATE TABLE silver_four_factors_team AS SELECT * FROM frame LIMIT 0")
        for _ in range(2):
            con.execute("DELETE FROM silver_four_factors_team WHERE _season = '2025-26'")
            con.execute("INSERT INTO silver_four_factors_team SELECT * FROM frame")
        (n,) = con.execute("SELECT COUNT(*) FROM silver_four_factors_team").fetchone()
        (nd,) = con.execute(
            "SELECT COUNT(DISTINCT Team_ID) FROM silver_four_factors_team").fetchone()
        assert n == len(out), "double write must hold the single-write row count"
        assert nd == n, "zero duplicate primary keys after rewrite"
    finally:
        con.close()
