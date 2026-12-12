import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

BACKEND = Path(__file__).resolve().parent.parent

import seed_player_impact as spi

rng = np.random.RandomState(7)

PLAYERS = [1001, 1002, 1003, 1004, 1005]
SEASONS = [(2022, "2021-22"), (2023, "2022-24".replace("24", "23")), (2024, "2023-24"),
           (2025, "2024-25"), (2026, "2025-26"), (2027, "2026-27")]

FEATURE_COLS = ["pts_p100", "fga_p100", "fg3a_p100", "fta_p100", "ts_pct", "efg_pct", "usg_pct",
                "three_point_attempt_rate", "free_throw_rate", "assisted2_pct", "assisted3_pct",
                "ast_p100", "ast_pct", "assist_to_tov", "tov_p100", "live_tov_p100", "dead_tov_p100",
                "oreb_pct", "dreb_pct", "stl_p100", "blk_p100", "pf_p100", "fouls_drawn_p100",
                "and1_trips_2pt_p100", "and1_trips_3pt_p100", "block_recovery_def_pct",
                "dreb_rim_p100", "dreb_mid_p100", "dreb_3_p100", "dreb_ft_p100",
                "deflections_p100", "charges_drawn_p100", "loose_balls_recovered_p100",
                "screen_assists_p100", "contested_shots_p100"]


def synth_box():
    rows = []
    for pid in PLAYERS:
        talent = rng.normal(0, 1)
        for sy, ss in SEASONS:
            if pid == 1005 and sy < 2026:
                continue
            r = {
                "player_id": pid,
                "player_name": f"Player {pid}",
                "season_end_year": sy,
                "_season": ss,
                "team_abbreviation": "BOS",
                "position": "G" if pid % 2 else "F",
                "age": 30.0,
                "gp": 60,
                "minutes": 1500.0,
                "possessions": 3000.0,
                "fga": 900.0,
                "fta": 200.0,
                "blocks_resolved": 40.0,
                "garbage_minutes_pct": 0.05,
            }
            for f in FEATURE_COLS:
                if f in ("ts_pct", "efg_pct"):
                    r[f] = 0.55 + 0.02 * talent + rng.normal(0, 0.005)
                elif f.endswith("_pct") and "p100" not in f:
                    r[f] = 0.15 + rng.normal(0, 0.01)
                else:
                    r[f] = 2.0 + 0.5 * talent + rng.normal(0, 0.1)
            if sy == 2027:
                for f in ("live_tov_p100", "dead_tov_p100", "and1_trips_2pt_p100",
                          "and1_trips_3pt_p100", "block_recovery_def_pct",
                          "dreb_rim_p100", "dreb_mid_p100", "dreb_3_p100", "dreb_ft_p100"):
                    r[f] = np.nan
            rows.append(r)
    return pd.DataFrame(rows)


def synth_targets(box, single=False):
    rows = []
    for _, r in box.iterrows():
        if r["season_end_year"] > 2026:
            continue
        base = (r["ts_pct"] - 0.55) * 150 + (r["ast_p100"] - 2.0) * 0.8
        rows.append({
            "player_id": r["player_id"],
            "season_end_year": r["season_end_year"],
            "_season": r["_season"],
            "orapm_target": base * 0.6,
            "drapm_target": base * 0.4,
            "rapm_target": base,
            "target_possessions": 5000.0,
            "target_se": 1.8,
            "target_weight": 0.3,
        })
    return pd.DataFrame(rows)


@pytest.fixture(scope="module")
def artifacts(tmp_path_factory):
    base = tmp_path_factory.mktemp("floorprint_artifacts")
    box = synth_box()
    window = synth_targets(box)
    single = synth_targets(box)
    positions = box[["player_id", "_season"]].copy()
    positions["position"] = box["position"]
    box.to_parquet(base / "impact_box_inputs_raw.parquet")
    window.to_parquet(base / "impact_rapm_window.parquet")
    single.to_parquet(base / "impact_rapm_single_season.parquet")
    positions.to_parquet(base / "_positions_modal.parquet")
    return base


@pytest.fixture(scope="module")
def wh(tmp_path_factory):
    import duckdb
    path = tmp_path_factory.mktemp("wh") / "warehouse.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_on_off_derived AS SELECT "
                "1001 AS player_id, 4.0 AS pts_per_100_possessions_diff, "
                "-2.0 AS pts_per_100_possessions_def_diff, '2026-27' AS _season")
    con.close()
    return path


@pytest.fixture(scope="module")
def built(artifacts, wh):
    import duckdb
    box, window, single, positions = spi.load_artifacts(artifacts)
    con = duckdb.connect(str(wh), read_only=True)
    try:
        full = spi.build_frame(box, window, single, positions, con, "2026-27")
    finally:
        con.close()
    return spi.output_frame(full, "2026-27"), full


def test_output_schema_exact(built):
    out, _ = built
    expected = [name for name, _ in spi.PUBLIC_SCHEMA[:-3]]
    assert list(out.columns) == expected


def test_one_row_per_player_season(built):
    out, _ = built
    assert not out.duplicated(["player_id", "_season"]).any()
    assert len(out) == len(PLAYERS) * len(SEASONS) - 4


def test_per100_scale_sane(built):
    out, _ = built
    assert out["floorprint"].abs().max() < 15.0
    hist = out[out["_season"] == "2025-26"]
    assert hist["floorprint"].abs().max() < 10.0


def test_current_rows_exist_and_flagged(built):
    out, _ = built
    cur = out[out["_season"] == "2026-27"]
    assert len(cur) == len(PLAYERS)
    assert cur["is_current"].all()
    assert not cur["is_current"].astype(bool).eq(False).all()
    hist = out[out["_season"] != "2026-27"]
    assert not hist["is_current"].any()


def test_no_zero_fill_lineup(built):
    out, _ = built
    cur = out[out["_season"] == "2026-27"]
    proxied = cur[cur["player_id"] == 1001].iloc[0]
    assert proxied["lineup_component_source"] == "onoff_proxy"
    assert proxied["floorprint_lineup"] is not None
    others = cur[cur["player_id"] != 1001]
    assert (others["lineup_component_source"] == "none").all()
    assert others["floorprint_lineup"].isna().all()
    assert not (others["floorprint_lineup"] == 0).any()


def test_blend_math(built):
    out, full = built
    m = out.merge(full[["player_id", "_season", "lineup_weight"]], on=["player_id", "_season"])
    for _, r in m.iterrows():
        w = r["lineup_weight"]
        lu = r["floorprint_lineup"] if pd.notna(r["floorprint_lineup"]) else 0.0
        expect = (1 - w) * r["floorprint_box"] + w * lu
        assert abs(r["floorprint"] - expect) < 1e-6


def test_historical_lineup_source(built):
    out, _ = built
    hist = out[out["_season"].isin(["2021-22", "2025-26"])]
    assert (hist["lineup_component_source"] == "possession_rapm").all()
    assert hist["floorprint_lineup"].notna().all()


def test_missing_pbp_features_not_zero_filled(built):
    _, full = built
    cur = full[full["_season"] == "2026-27"]
    assert cur["floorprint_box"].notna().all()
    prior_rows = full[(full["_season"] == "2026-27")]
    assert prior_rows["prior_floorprint"].notna().all()


def test_public_schema_types_in_write(tmp_path, artifacts, wh, monkeypatch):
    import duckdb
    from shared import store
    monkeypatch.setattr(store, "DB_PATH", wh)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    monkeypatch.setenv("DIME_FLOORPRINT_ARTIFACTS", str(artifacts))
    spi.main()
    con = duckdb.connect(str(wh), read_only=True)
    try:
        cols = {r[0]: r[1] for r in con.execute('DESCRIBE "silver_player_impact"').fetchall()}
        for name, typ in spi.PUBLIC_SCHEMA:
            assert name in cols, f"missing column {name}"
        n = con.execute("SELECT count(*) FROM silver_player_impact").fetchone()[0]
        assert n > 0
        pid, season = con.execute(
            "SELECT player_id, _season FROM silver_player_impact LIMIT 1").fetchone()
        assert isinstance(pid, int)
        dupes = con.execute(
            "SELECT count(*) - count(DISTINCT player_id || '|' || _season) "
            "FROM silver_player_impact").fetchone()[0]
        assert dupes == 0
    finally:
        con.close()


def test_single_season_rapm_fit_shape():
    n = 2000
    pids = list(range(2000, 2060))
    rows = {
        "game_id": ["0022300001"] * n,
        "points": rng.choice([0, 1, 2, 3], size=n).astype(float),
        "offense_team_id": [1] * n,
        "offense_home": rng.choice([0.0, 1.0], size=n),
    }
    for i, c in enumerate(spi.OFF):
        rows[c] = [rng.choice(pids) for _ in range(n)]
    for i, c in enumerate(spi.DEF):
        rows[c] = [rng.choice(pids) for _ in range(n)]
    df = pd.DataFrame(rows)
    fitted = spi.fit_single_season_rapm(df)
    assert len(fitted) > 30
    assert fitted["rapm"].abs().mean() > 0
    wm = np.average(fitted["rapm"], weights=fitted["lineup_possessions"])
    assert abs(wm) < 0.5
    assert fitted["rapm"].abs().max() < 30
