import duckdb
import pytest


BOTH_SEASONS = ("2025-26", "2026-27")
PRIOR_ONLY = ("2025-26",)
GAME_IDS = {"2025-26": "0022500001", "2026-27": "0022600001"}
PREFIXES = {"2025-26": "Prior", "2026-27": "Current"}


def _insert_player_rows(con, season: str, prefix: str) -> None:
    players = [
        (1, f"{prefix} Alpha", "BOS", 1, 50, 1650, 1250, 500, 400, 400, 70, 40, 1100, season),
        (2, f"{prefix} Beta", "LAL", 2, 50, 1650, 1500, 250, 180, 200, 50, 25, 1000, season),
        (3, f"{prefix} Gamma", "NYK", 3, 50, 1650, 1100, 350, 280, 300, 55, 30, 900, season),
    ]
    con.executemany("INSERT INTO silver_leaders_pts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", players)
    advanced = [
        (1, 25.0, 0.620, 8.0, 105.0, season),
        (2, 25.0, 0.590, 1.0, 112.0, season),
        (3, 25.0, 0.570, 4.0, 108.0, season),
    ]
    con.executemany("INSERT INTO silver_advanced VALUES (?,?,?,?,?,?)", advanced)
    standings = [
        (1, 39, 11, 110.0, season),
        (2, 20, 30, 116.0, season),
        (3, 28, 22, 113.0, season),
    ]
    con.executemany("INSERT INTO silver_standings VALUES (?,?,?,?,?)", standings)


@pytest.fixture()
def awards_warehouse(monkeypatch, tmp_path, request):
    boxscore_seasons, leader_seasons = getattr(
        request, "param", (BOTH_SEASONS, BOTH_SEASONS))
    path = tmp_path / "awards.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, _season VARCHAR)")
        con.executemany(
            "INSERT INTO silver_boxscores VALUES (?, ?)",
            [(GAME_IDS[season], season) for season in boxscore_seasons],
        )
        con.execute(
            "CREATE TABLE silver_leaders_pts (PLAYER_ID INTEGER, PLAYER VARCHAR, "
            "TEAM VARCHAR, TEAM_ID INTEGER, GP INTEGER, MIN DOUBLE, PTS DOUBLE, "
            "REB DOUBLE, DREB DOUBLE, AST DOUBLE, STL DOUBLE, BLK DOUBLE, "
            "EFF DOUBLE, _season VARCHAR)"
        )
        con.execute(
            "CREATE TABLE silver_advanced (PLAYER_ID INTEGER, AGE DOUBLE, "
            "TS_PCT DOUBLE, NET_RATING DOUBLE, DEF_RATING DOUBLE, _season VARCHAR)"
        )
        con.execute(
            "CREATE TABLE silver_standings (TeamID INTEGER, WINS INTEGER, "
            "LOSSES INTEGER, OppPointsPG DOUBLE, _season VARCHAR)"
        )
        for season in leader_seasons:
            _insert_player_rows(con, season, PREFIXES[season])
    finally:
        con.close()

    from shared import coverage, store
    from shared.tools import _core

    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_pool_clear()
    store.warehouse_tables_cache_clear()
    store.warehouse_identity_cache_clear()
    coverage.coverage_cache_clear()
    _core.last_completed_season_cache_clear()
    yield path
    store.warehouse_pool_clear()
    store.warehouse_tables_cache_clear()
    store.warehouse_identity_cache_clear()
    coverage.coverage_cache_clear()
    _core.last_completed_season_cache_clear()


def test_award_race_defaults_to_latest_covered_input_season(awards_warehouse):
    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MVP"})

    assert race["ok"] is True, race
    assert race["meta"]["season"] == "2026-27"
    assert {row["player"] for row in race["rows"]["candidates"]} <= {
        "Current Alpha", "Current Beta", "Current Gamma"
    }


@pytest.mark.parametrize("awards_warehouse", [(PRIOR_ONLY, BOTH_SEASONS)], indirect=True)
def test_award_race_default_follows_leaders_when_leaders_are_ahead(awards_warehouse):
    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MVP"})

    assert race["ok"] is True, race
    assert race["meta"]["season"] == "2026-27"
    assert {row["player"] for row in race["rows"]["candidates"]} <= {
        "Current Alpha", "Current Beta", "Current Gamma"
    }


@pytest.mark.parametrize("awards_warehouse", [(BOTH_SEASONS, PRIOR_ONLY)], indirect=True)
def test_award_race_default_stays_on_prior_leaders_season(awards_warehouse):
    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MVP"})

    assert race["ok"] is True, race
    assert race["meta"]["season"] == "2025-26"
    assert {row["player"] for row in race["rows"]["candidates"]} <= {
        "Prior Alpha", "Prior Beta", "Prior Gamma"
    }


def test_product_awards_season_uses_latest_covered_input_season(awards_warehouse):
    from analyst.direct_data import product_awards

    payload = product_awards.invoke({"season": ""})

    assert payload["season"] == "2026-27"
    boards = {board["award"]: board for board in payload["awards"]}
    assert boards["MVP"]["season"] == "2026-27"


def test_team_win_percentage_driver_remains_fraction_scale(awards_warehouse):
    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MVP", "season": "2026-27"})

    assert race["ok"] is True, race
    alpha = next(row for row in race["rows"]["candidates"] if row["player"] == "Current Alpha")
    driver = next(row for row in alpha["drivers"] if row["stat"] == "team win%")
    assert driver["value"] == pytest.approx(0.78)
    assert "team win% at 78.0" in alpha["case_for"]


def test_inseason_award_race_prorates_games_and_minutes_gates(awards_warehouse):
    import duckdb

    con = duckdb.connect(str(awards_warehouse))
    try:
        con.execute("UPDATE silver_leaders_pts SET GP=10, MIN=260 WHERE _season='2026-27'")
    finally:
        con.close()

    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MVP", "season": "2026-27"})

    assert race["ok"] is True, race
    assert race["meta"]["qualification"] == "GP>=5, MIN>=125"
    assert race["meta"]["full_season_qualification"] == "GP>=20, MIN>=500"
    assert "half the maximum games played" in race["meta"]["qualification_basis"]
    assert race["rows"]["candidates"]


def test_mip_race_uses_prior_season_per_player_improvement(awards_warehouse):
    import duckdb

    con = duckdb.connect(str(awards_warehouse))
    try:
        con.execute("UPDATE silver_leaders_pts SET PTS=1000, AST=300, REB=350, EFF=800 WHERE _season='2025-26' AND PLAYER_ID=1")
    finally:
        con.close()

    from shared.tools.awards import get_award_race

    race = get_award_race.invoke({"award": "MIP", "season": "2026-27"})

    assert race["ok"] is True, race
    assert race["rows"]["candidates"][0]["player"] == "Current Alpha"
    assert "prior-season baseline" in race["meta"]["method"]
    assert "PPG jump" in race["meta"]["formula"]


def test_product_awards_includes_prorated_candidates(awards_warehouse):
    import duckdb

    con = duckdb.connect(str(awards_warehouse))
    try:
        con.execute("UPDATE silver_leaders_pts SET GP=10, MIN=260 WHERE _season='2026-27'")
    finally:
        con.close()

    from analyst.direct_data import product_awards

    payload = product_awards.invoke({"season": "2026-27"})
    boards = {board["award"]: board for board in payload["awards"]}

    assert boards["MVP"]["ok"] is True, boards["MVP"]
    assert boards["MVP"]["candidates"]


def test_award_race_carries_floorprint_impact_when_present(awards_warehouse):
    con = duckdb.connect(str(awards_warehouse))
    try:
        con.execute(
            "CREATE TABLE silver_player_impact (player_id BIGINT, _season VARCHAR, "
            "floorprint DOUBLE, floorprint_offense DOUBLE, floorprint_defense DOUBLE, "
            "floorprint_box DOUBLE, floorprint_lineup DOUBLE, lineup_reliability DOUBLE, "
            "lineup_component_source VARCHAR)"
        )
        con.execute(
            "INSERT INTO silver_player_impact VALUES (1, '2026-27', 5.42, 3.21, 2.21, 4.82, 6.14, 0.72, 'possession_rapm')"
        )
    finally:
        con.close()

    from shared import store
    from shared.tools.awards import get_award_race

    store.warehouse_tables_cache_clear()
    race = get_award_race.invoke({"award": "MVP", "season": "2026-27"})

    assert race["ok"] is True, race
    alpha = next(row for row in race["rows"]["candidates"] if row["player"] == "Current Alpha")
    assert alpha["floorprint"] == pytest.approx(5.42)
    assert alpha["floorprint_offense"] == pytest.approx(3.21)
    assert alpha["floorprint_defense"] == pytest.approx(2.21)
    assert alpha["floorprint_box"] == pytest.approx(4.82)
    assert alpha["floorprint_lineup"] == pytest.approx(6.14)
    assert alpha["lineup_reliability"] == pytest.approx(0.72)
    assert alpha["lineup_component_source"] == "possession_rapm"
    assert alpha["minutes"] == pytest.approx(1650)
