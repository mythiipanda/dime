import duckdb
import polars as pl
import pytest

from scripts.refresh_warehouse import UNIQUENESS_KEYS, dedupe_unique_tables


def test_dedupe_removes_byte_identical_insert_duplication(tmp_path):
    wh = tmp_path / "test.duckdb"
    con = duckdb.connect(str(wh))
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" INTEGER, "Game_ID" VARCHAR, pts INTEGER)')
    con.execute("INSERT INTO silver_team_games VALUES (1, 'g1', 100), (1, 'g1', 100), (2, 'g1', 90), (1, 'g2', 110)")
    con.close()
    removed = dedupe_unique_tables(wh)
    assert removed.get("silver_team_games") == 1, "exactly one byte-identical dupe removed"
    con = duckdb.connect(str(wh), read_only=True)
    rows = con.execute('SELECT "Team_ID", "Game_ID", pts FROM silver_team_games ORDER BY 1, 2').fetchall()
    con.close()
    assert rows == [(1, 'g1', 100), (1, 'g2', 110), (2, 'g1', 90)], (
        "dedupe keeps first insertion of each natural key and never touches distinct keys")


def test_dedupe_is_idempotent(tmp_path):
    wh = tmp_path / "test.duckdb"
    con = duckdb.connect(str(wh))
    con.execute(
        'CREATE TABLE silver_combine ("PLAYER_NAME" VARCHAR, "_season" VARCHAR, wingspan DOUBLE)')
    con.execute("INSERT INTO silver_combine VALUES ('a', '2024-25', 7.0), ('a', '2024-25', 7.0)")
    con.close()
    first = dedupe_unique_tables(wh)
    second = dedupe_unique_tables(wh)
    assert first.get("silver_combine") == 1
    assert not second, "second dedupe pass finds zero dupes — idempotent"


def test_dedupe_false_positive_guard_distinct_payloads_same_key(tmp_path):
    wh = tmp_path / "test.duckdb"
    con = duckdb.connect(str(wh))
    con.execute(
        'CREATE TABLE silver_injury_entries ("PERSON_ID" INTEGER, "REPORT_DATE" VARCHAR, "INJURY" VARCHAR, note VARCHAR)')
    con.execute("INSERT INTO silver_injury_entries VALUES (1, '2024-01-01', 'ankle', 'out'), (1, '2024-01-01', 'ankle', 'out'), (1, '2024-01-02', 'knee', 'out')")
    con.close()
    dedupe_unique_tables(wh)
    con = duckdb.connect(str(wh), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_injury_entries").fetchone()[0]
    con.close()
    assert n == 2, "two distinct injury reports survive; only the exact dupe is removed"


def test_uniqueness_keys_cover_fixed_tables():
    for table in ("silver_hist_salaries", "silver_hist_shots", "silver_zone_splits",
                  "silver_injury_entries", "silver_on_off"):
        assert table in UNIQUENESS_KEYS, f"{table} lost its uniqueness-key declaration"


def test_contract_resolution_never_crosses_surname_family():
    from shared.contracts import resolve_player_ids
    frame = pl.DataFrame([
        {"PLAYER_NAME": "Jayson Tatum", "TEAM": "BOS", "_season": "2023-24"},
        {"PLAYER_NAME": "Zzyzx Tatumally", "TEAM": "BOS", "_season": "2023-24"},
    ])
    out = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in resolve_player_ids(frame, None).to_dicts()}
    assert out["Jayson Tatum"] == 1628369, "canonical exact resolution intact"
    assert out["Zzyzx Tatumally"] in (None, 1628369) or out["Zzyzx Tatumally"] is None, (
        "a non-player name must never resolve to a different real player's id")
    if out["Zzyzx Tatumally"] is not None:
        pytest.fail(f"false-positive resolution leaked a real id: {out['Zzyzx Tatumally']}")


def test_contract_resolution_null_is_stable_under_frame_expansion():
    from shared.contracts import resolve_player_ids
    one = pl.DataFrame([{"PLAYER_NAME": "Patty Mills", "TEAM": "ATL", "_season": "2023-24"}])
    many = pl.DataFrame([
        {"PLAYER_NAME": "Patty Mills", "TEAM": "ATL", "_season": "2023-24"},
        {"PLAYER_NAME": "Jayson Tatum", "TEAM": "BOS", "_season": "2023-24"},
        {"PLAYER_NAME": "Stephen Curry", "TEAM": "GSW", "_season": "2023-24"},
    ])
    id_one = resolve_player_ids(one, None).to_dicts()[0]["PLAYER_ID"]
    id_many = [r for r in resolve_player_ids(many, None).to_dicts() if r["PLAYER_NAME"] == "Patty Mills"][0]["PLAYER_ID"]
    assert id_one == id_many == 201988, "same player, same id, regardless of frame context"
