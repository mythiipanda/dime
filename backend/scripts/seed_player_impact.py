import os
import shutil
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
import pandas as pd

TABLE = "silver_player_impact"
MODEL_VERSION = "floorprint-v1"
BLEND_CAP = 0.70
BLEND_DENOM = 750.0
LINEUP_SHRINK_K = 1500.0
PROXY_SHRINK_K = 300.0
PRIOR_BLEND_DENOM = 900.0
SPM_ALPHA = 3.0
RAPM_SINGLE_ALPHA = 5000.0
MIN_TRAIN_MINUTES = 250.0

FAMILIES = {
    "eff": {"feats": ["ts_pct", "efg_pct"], "K": 500.0, "denom": "shooting"},
    "rate": {"feats": ["pts_p100", "fga_p100", "fg3a_p100", "fta_p100", "usg_pct",
                        "ast_p100", "ast_pct", "assist_to_tov", "tov_p100",
                        "live_tov_p100", "dead_tov_p100", "three_point_attempt_rate",
                        "free_throw_rate", "assisted2_pct", "assisted3_pct"], "K": 700.0, "denom": "poss"},
    "reb": {"feats": ["oreb_pct", "dreb_pct"], "K": 900.0, "denom": "poss"},
    "defhustle": {"feats": ["stl_p100", "blk_p100", "pf_p100", "fouls_drawn_p100",
                            "deflections_p100", "charges_drawn_p100", "loose_balls_recovered_p100",
                            "screen_assists_p100", "contested_shots_p100"], "K": 1200.0, "denom": "poss"},
    "and1": {"feats": ["and1_trips_2pt_p100", "and1_trips_3pt_p100"], "K": 1000.0, "denom": "poss"},
    "blkrec": {"feats": ["block_recovery_def_pct"], "K": 150.0, "denom": "blocks_resolved"},
    "drebsplit": {"feats": ["dreb_rim_p100", "dreb_mid_p100", "dreb_3_p100", "dreb_ft_p100"], "K": 1000.0, "denom": "poss"},
}
FEATURES = [f for fam in FAMILIES.values() for f in fam["feats"]]
FEAT_FAM = {f: fam for fam, d in FAMILIES.items() for f in d["feats"]}

OFF = [f"off_player_{i}" for i in range(1, 6)]
DEF = [f"def_player_{i}" for i in range(1, 6)]

PUBLIC_SCHEMA = [
    ("player_id", "BIGINT"),
    ("player_name", "VARCHAR"),
    ("team_abbreviation", "VARCHAR"),
    ("_season", "VARCHAR"),
    ("season_end_year", "INTEGER"),
    ("asof_date", "VARCHAR"),
    ("gp", "BIGINT"),
    ("minutes", "DOUBLE"),
    ("possessions", "DOUBLE"),
    ("floorprint", "DOUBLE"),
    ("floorprint_offense", "DOUBLE"),
    ("floorprint_defense", "DOUBLE"),
    ("floorprint_box", "DOUBLE"),
    ("floorprint_box_offense", "DOUBLE"),
    ("floorprint_box_defense", "DOUBLE"),
    ("floorprint_lineup", "DOUBLE"),
    ("lineup_component_source", "VARCHAR"),
    ("box_reliability", "DOUBLE"),
    ("lineup_reliability", "DOUBLE"),
    ("minutes_reliability", "DOUBLE"),
    ("prior_floorprint", "DOUBLE"),
    ("target_rapm", "DOUBLE"),
    ("target_rapm_se", "DOUBLE"),
    ("garbage_minutes_pct", "DOUBLE"),
    ("is_current", "BOOLEAN"),
    ("model_version", "VARCHAR"),
    ("_source", "VARCHAR"),
    ("_fetched_at", "VARCHAR"),
    ("_entity", "VARCHAR"),
]

REQUIRED_ARTIFACTS = [
    "impact_box_inputs_raw.parquet",
    "impact_rapm_window.parquet",
    "impact_rapm_single_season.parquet",
    "_positions_modal.parquet",
]


def artifact_dir():
    raw = os.environ.get("DIME_FLOORPRINT_ARTIFACTS", "")
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(__file__).resolve().parent.parent / "data" / "floorprint"


def load_artifacts(base):
    base = Path(base)
    missing = [name for name in REQUIRED_ARTIFACTS if not (base / name).is_file()]
    if missing:
        base.mkdir(parents=True, exist_ok=True)
        try:
            from huggingface_hub import hf_hub_download
            for name in missing:
                got = hf_hub_download(repo_id="mythiix/dime-warehouse",
                                      filename=f"floorprint/{name}",
                                      repo_type="dataset",
                                      token=os.environ.get("HF_TOKEN"))
                shutil.copy2(got, base / name)
        except Exception as exc:
            raise FileNotFoundError(
                f"floorprint artifacts missing under {base}: {', '.join(missing)}; "
                f"dataset fallback failed ({exc!r}); generate them with the scripted "
                "lane pipeline (floorprint laneA laneB laneC scripts) or stage the "
                "versioned artifacts") from exc
    box = pd.read_parquet(base / "impact_box_inputs_raw.parquet")
    window = pd.read_parquet(base / "impact_rapm_window.parquet")
    single = pd.read_parquet(base / "impact_rapm_single_season.parquet")
    positions = pd.read_parquet(base / "_positions_modal.parquet")
    return box, window, single, positions


def denom_for(feat, df):
    fam = FAMILIES[FEAT_FAM[feat]]
    if fam["denom"] == "shooting":
        return df["fga"].astype(float) + 0.44 * df["fta"].astype(float)
    if fam["denom"] == "blocks_resolved":
        return df["blocks_resolved"].astype(float)
    return df["possessions"].astype(float)


def compute_priors(box):
    box = box.sort_values(["player_id", "season_end_year"]).reset_index(drop=True)
    n_rows = len(box)
    years = box["season_end_year"].to_numpy()
    pids = box["player_id"].to_numpy()
    raw = {}
    den = {}
    for f in FEATURES:
        d = denom_for(f, box)
        r = box[f].astype(float).copy()
        bad = r.isna() | d.isna() | (d <= 0)
        raw[f] = r.to_numpy()
        den[f] = d.where(~bad, 0.0).to_numpy()
    prior_num = {f: np.zeros(n_rows) for f in FEATURES}
    prior_den = {f: np.zeros(n_rows) for f in FEATURES}
    idx_map = {}
    for i in range(n_rows):
        idx_map[(pids[i], years[i])] = i
    decay = {1: 0.65, 2: 0.65 ** 2, 3: 0.65 ** 3}
    for i in range(n_rows):
        for lag in (1, 2, 3):
            j = idx_map.get((pids[i], years[i] - lag))
            if j is None:
                continue
            w = decay[lag]
            for f in FEATURES:
                rj = raw[f][j]
                nj = den[f][j]
                if not np.isnan(rj) and nj > 0:
                    prior_num[f][i] += w * nj * rj
                    prior_den[f][i] += w * nj
    return box, raw, den, prior_num, prior_den


def shrink_features(box, raw, den, prior_num, prior_den):
    posarr = box["position_final"].to_numpy()
    shrunk = {}
    priors_only = {}
    for f in FEATURES:
        r = raw[f]
        n = den[f]
        ok = ~np.isnan(r) & (n > 0)
        league = np.nan
        if ok.sum() > 0:
            league = float((r[ok] * n[ok]).sum() / n[ok].sum())
        posmean = {}
        dfp = pd.DataFrame({"pos": posarr[ok], "r": r[ok], "n": n[ok]})
        for p, g in dfp.groupby("pos"):
            if pd.isna(p):
                continue
            if len(g) >= 5:
                posmean[p] = float((g["r"] * g["n"]).sum() / g["n"].sum())
        pnum = prior_num[f]
        pden = prior_den[f]
        pr = np.where(pden > 0, pnum / np.maximum(pden, 1e-12), np.nan)
        fb = np.array([posmean.get(pp, np.nan) if pd.notna(pp) else np.nan for pp in posarr])
        fb = np.where(np.isnan(fb), league, fb)
        pr_eff = np.where(
            pden >= 300, pr,
            np.where((pden > 0) & ~np.isnan(fb),
                     (pden / (pden + 300.0)) * pr + (1 - pden / (pden + 300.0)) * fb,
                     fb))
        priors_only[f] = pr_eff
        K = FAMILIES[FEAT_FAM[f]]["K"]
        rel = np.where(n > 0, n / (n + K), 0.0)
        obs = r
        out = np.where(np.isnan(obs) | (n <= 0), pr_eff,
                       np.where(np.isnan(pr_eff), obs, rel * obs + (1 - rel) * pr_eff))
        shrunk[f] = out
    return shrunk, priors_only


def prep_fit(Xtr):
    lo = np.nanpercentile(Xtr, 1, axis=0)
    hi = np.nanpercentile(Xtr, 99, axis=0)
    Xc = np.clip(Xtr, lo, hi)
    mu = np.nanmean(Xc, axis=0)
    sd = np.nanstd(Xc, axis=0)
    sd[sd == 0] = 1.0
    return mu, sd, lo, hi


def apply_prep(X, mu, sd, lo, hi):
    Xc = np.clip(X, lo, hi)
    Xf = Xc.copy()
    for j in range(Xf.shape[1]):
        Xf[np.isnan(Xf[:, j]), j] = mu[j]
    return (Xf - mu) / sd


def fit_spm(box, shrunk):
    from sklearn.linear_model import Ridge
    trmask = ((box["season_end_year"] >= 2022) & (box["minutes"] >= MIN_TRAIN_MINUTES)
              & box["orapm_target"].notna())
    tridx = box.index[trmask]
    S = pd.DataFrame({f: shrunk[f] for f in FEATURES})
    Xtr = S.loc[tridx, FEATURES].to_numpy(dtype=float)
    mu, sd, lo, hi = prep_fit(Xtr)
    Xtr_s = apply_prep(Xtr, mu, sd, lo, hi)
    models = {}
    for tcol, nm in [("orapm_target", "offense"), ("drapm_target", "defense")]:
        ytr = box.loc[tridx, tcol].to_numpy()
        w = box.loc[tridx, "target_weight"].to_numpy()
        w = w / w.mean()
        r = Ridge(alpha=SPM_ALPHA, fit_intercept=True)
        r.fit(Xtr_s, ytr, sample_weight=w)
        models[nm] = r
    return {"models": models, "mu": mu, "sd": sd, "lo": lo, "hi": hi}


def spm_predict(fit, feature_map, box):
    S = pd.DataFrame({f: feature_map[f] for f in FEATURES})
    X = S.loc[:, FEATURES].to_numpy(dtype=float)
    Xs = apply_prep(X, fit["mu"], fit["sd"], fit["lo"], fit["hi"])
    off = fit["models"]["offense"].predict(Xs)
    dfn = fit["models"]["defense"].predict(Xs)
    return off, dfn


def fit_single_season_rapm(poss_df, alpha=RAPM_SINGLE_ALPHA):
    from scipy.sparse import csr_matrix
    from sklearn.linear_model import Ridge
    pts = poss_df["points"].astype(float).to_numpy()
    players = sorted({int(v) for c in OFF + DEF for v in poss_df[c].to_numpy()})
    idx = {p: k for k, p in enumerate(players)}
    n = len(pts)
    width = 2 * len(players) + 1
    rows, cols, data = [], [], []
    rownum = 0
    off_pos = poss_df[OFF].to_numpy()
    def_pos = poss_df[DEF].to_numpy()
    home = poss_df["offense_home"].astype(float).to_numpy()
    for i in range(n):
        rows.append(i)
        cols.append(width - 1)
        data.append(home[i])
        for k in range(5):
            rows.append(i)
            cols.append(idx[int(off_pos[i, k])])
            data.append(1.0)
            rows.append(i)
            cols.append(len(players) + idx[int(def_pos[i, k])])
            data.append(1.0)
        rownum += 1
    X = csr_matrix((data, (rows, cols)), shape=(n, width))
    model = Ridge(alpha=alpha, fit_intercept=True)
    model.fit(X, pts)
    coef = model.coef_
    off_c = coef[:len(players)]
    def_c = coef[len(players):2 * len(players)]
    off_counts = np.zeros(len(players))
    def_counts = np.zeros(len(players))
    for i in range(n):
        for k in range(5):
            off_counts[idx[int(off_pos[i, k])]] += 1
            def_counts[idx[int(def_pos[i, k])]] += 1
    off_mean = float(np.sum(off_c * off_counts) / max(off_counts.sum(), 1))
    def_mean = float(np.sum(def_c * def_counts) / max(def_counts.sum(), 1))
    out = []
    for p, k in idx.items():
        o = (off_c[k] - off_mean) * 100.0
        d = -(def_c[k] - def_mean) * 100.0
        poss = off_counts[k] + def_counts[k]
        out.append({"player_id": p, "orapm": o, "drapm": d, "rapm": o + d,
                    "lineup_possessions": poss})
    return pd.DataFrame(out)


def load_current_possessions(con, season):
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_hist_possessions" not in tables:
        return None
    n = con.execute(
        "SELECT count(*) FROM silver_hist_possessions WHERE _season = ?",
        [season]).fetchone()[0]
    if not n:
        return None
    cols = ", ".join(["game_id", "points", "offense_team_id"] + OFF + DEF)
    df = con.execute(
        f"SELECT {cols} FROM silver_hist_possessions "
        "WHERE _season = ? AND substr(game_id, 1, 3) = '002' "
        "AND count_as_possession = 'true' AND coalesce(garbage, 0) = 0 "
        "AND points between 0 and 7",
        [season]).df()
    if df.empty:
        return None
    if "silver_hist_gamelogs" in tables:
        gl = con.execute(
            "SELECT game_id, "
            "max(case when matchup like '% vs. %' then team_id end) as home_team_id, "
            "max(case when matchup like '% @ %' then team_id end) as away_team_id "
            "FROM silver_hist_gamelogs WHERE substr(game_id,1,3)='002' GROUP BY game_id").df()
        df = df.merge(gl, on="game_id", how="left")
        resolved = df["home_team_id"].notna() & df["away_team_id"].notna()
        df = df[resolved].copy()
        df["offense_home"] = (df["offense_team_id"] == df["home_team_id"]).astype(float)
        return df
    df["offense_home"] = 0.0
    return df


def build_current_lineup(con, season, minutes_by_player):
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    poss = load_current_possessions(con, season)
    if poss is not None and len(poss) > 20000:
        fitted = fit_single_season_rapm(poss.dropna(subset=["offense_home"]))
        fitted["shrunk_net"] = fitted["rapm"] * fitted["lineup_possessions"] / (
            fitted["lineup_possessions"] + LINEUP_SHRINK_K)
        fitted["shrunk_off"] = fitted["orapm"] * fitted["lineup_possessions"] / (
            fitted["lineup_possessions"] + LINEUP_SHRINK_K)
        fitted["shrunk_def"] = fitted["drapm"] * fitted["lineup_possessions"] / (
            fitted["lineup_possessions"] + LINEUP_SHRINK_K)
        fitted["reliability"] = fitted["lineup_possessions"] / (
            fitted["lineup_possessions"] + LINEUP_SHRINK_K)
        fitted["source"] = "possession_rapm"
        return fitted[["player_id", "shrunk_net", "shrunk_off", "shrunk_def",
                       "reliability", "lineup_possessions", "source"]]
    if "silver_on_off_derived" not in tables:
        return pd.DataFrame(columns=["player_id", "shrunk_net", "shrunk_off", "shrunk_def",
                                     "reliability", "lineup_possessions", "source"])
    rows = con.execute(
        "SELECT player_id, pts_per_100_possessions_diff, "
        "pts_per_100_possessions_def_diff FROM silver_on_off_derived "
        "WHERE _season = ?", [season]).df()
    if rows.empty:
        return pd.DataFrame(columns=["player_id", "shrunk_net", "shrunk_off", "shrunk_def",
                                     "reliability", "lineup_possessions", "source"])
    rows["minutes"] = rows["player_id"].map(minutes_by_player).fillna(0.0)
    rel = rows["minutes"] / (rows["minutes"] + PROXY_SHRINK_K)
    rows["shrunk_off"] = rel * rows["pts_per_100_possessions_diff"].astype(float)
    rows["shrunk_def"] = rel * (-rows["pts_per_100_possessions_def_diff"].astype(float))
    rows["shrunk_net"] = rows["shrunk_off"] + rows["shrunk_def"]
    rows["reliability"] = rel
    rows["lineup_possessions"] = rows["minutes"]
    rows["source"] = "onoff_proxy"
    return rows[["player_id", "shrunk_net", "shrunk_off", "shrunk_def",
                 "reliability", "lineup_possessions", "source"]]


def assemble(box, window, single, current_season, current_lineup):
    box = box.copy()
    first_season = box.groupby("player_id")["season_end_year"].min().to_dict()
    box["minutes_reliability"] = box["minutes"].astype(float) / (
        box["minutes"].astype(float) + 1000.0)
    poss = box["possessions"].astype(float).to_numpy()
    fam_rels = []
    for fam, d in FAMILIES.items():
        fam_rels.append(poss / (poss + d["K"]))
    box["box_reliability"] = np.mean(fam_rels, axis=0)

    lu_hist = single[["player_id", "season_end_year", "rapm_target", "orapm_target",
                      "drapm_target", "target_possessions"]].copy()
    lu_hist = lu_hist.rename(columns={"rapm_target": "lin_rapm", "orapm_target": "lin_orapm",
                                      "drapm_target": "lin_drapm"})
    shrink = lu_hist["target_possessions"] / (lu_hist["target_possessions"] + LINEUP_SHRINK_K)
    lu_hist["shrunk_net"] = lu_hist["lin_rapm"] * shrink
    lu_hist["shrunk_off"] = lu_hist["lin_orapm"] * shrink
    lu_hist["shrunk_def"] = lu_hist["lin_drapm"] * shrink
    lu_hist["reliability"] = shrink
    lu_hist["source"] = "possession_rapm"
    lu_hist = lu_hist.rename(columns={"target_possessions": "lineup_possessions"})

    box = box.merge(
        lu_hist[["player_id", "season_end_year", "shrunk_net", "shrunk_off", "shrunk_def",
                 "reliability", "lineup_possessions", "source"]],
        on=["player_id", "season_end_year"], how="left")

    cur_year = int(current_season[:4]) + 1
    cur_mask = box["season_end_year"] == cur_year
    idx = box.index[cur_mask]
    for col in ["shrunk_net", "shrunk_off", "shrunk_def", "reliability", "lineup_possessions"]:
        box.loc[idx, col] = np.nan
    box.loc[idx, "source"] = "none"
    if current_lineup is not None and len(current_lineup):
        cl = current_lineup.set_index("player_id")
        present = box.loc[idx, "player_id"].isin(cl.index)
        pidx = box.loc[idx][present].index
        for col in ["shrunk_net", "shrunk_off", "shrunk_def", "reliability", "lineup_possessions", "source"]:
            box.loc[pidx, col] = box.loc[pidx, "player_id"].map(cl[col]).to_numpy()

    lp = box["lineup_possessions"].astype(float).fillna(0.0)
    wline = BLEND_CAP * lp / (lp + BLEND_DENOM)
    has_lineup = box["shrunk_net"].notna()
    wline = wline.where(has_lineup, 0.0)
    box["lineup_weight"] = wline
    box["floorprint_lineup"] = box["shrunk_net"]
    box["lineup_reliability"] = box["reliability"].fillna(0.0)
    box["lineup_component_source"] = box["source"].fillna("none")

    box["floorprint"] = ((1 - wline) * box["floorprint_box"].astype(float)
                         + wline * box["shrunk_net"].fillna(0.0))
    box["floorprint_offense"] = ((1 - wline) * box["floorprint_box_offense"].astype(float)
                                 + wline * box["shrunk_off"].fillna(0.0))
    box["floorprint_defense"] = ((1 - wline) * box["floorprint_box_defense"].astype(float)
                                 + wline * box["shrunk_def"].fillna(0.0))
    box["is_current"] = box["season_end_year"] == cur_year

    tw = window[["player_id", "season_end_year", "rapm_target", "target_se"]].rename(
        columns={"rapm_target": "target_rapm", "target_se": "target_rapm_se"})
    box = box.merge(tw, on=["player_id", "season_end_year"], how="left")
    return box, first_season


def norm_text(name):
    if pd.isna(name):
        return ""
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode()
    return "".join(c for c in s.lower() if c.isalnum())


def build_frame(box, window, single, positions, con, current_season):
    box = box.merge(positions.rename(columns={"position": "pos_wh"}),
                    on=["player_id", "_season"], how="left")
    box["position_final"] = box["position"].where(
        box["position"].notna() & (box["position"].astype(str) != "None"), box["pos_wh"])
    twi = window[["player_id", "season_end_year", "orapm_target", "drapm_target",
                  "target_weight"]].copy()
    box = box.merge(twi, on=["player_id", "season_end_year"], how="left")
    box, raw, den, prior_num, prior_den = compute_priors(box)
    shrunk, priors_only = shrink_features(box, raw, den, prior_num, prior_den)
    fit = fit_spm(box, shrunk)
    off, dfn = spm_predict(fit, shrunk, box)
    box["floorprint_box_offense_raw"] = off
    box["floorprint_box_defense_raw"] = dfn
    off_p, dfn_p = spm_predict(fit, priors_only, box)
    box["prior_floorprint"] = off_p + dfn_p

    cur_year = int(current_season[:4]) + 1
    poss = box["possessions"].astype(float)
    rel = poss / (poss + PRIOR_BLEND_DENOM)
    is_cur = box["season_end_year"] == cur_year
    base_off = box["floorprint_box_offense_raw"].astype(float)
    base_def = box["floorprint_box_defense_raw"].astype(float)
    box["floorprint_box_offense"] = base_off
    box["floorprint_box_defense"] = base_def
    box.loc[is_cur, "floorprint_box_offense"] = (
        rel[is_cur] * base_off[is_cur] + (1 - rel[is_cur]) * (off_p[is_cur]))
    box.loc[is_cur, "floorprint_box_defense"] = (
        rel[is_cur] * base_def[is_cur] + (1 - rel[is_cur]) * (dfn_p[is_cur]))
    box["floorprint_box"] = box["floorprint_box_offense"] + box["floorprint_box_defense"]

    minutes_by_player = box[is_cur].set_index("player_id")["minutes"].to_dict()
    current_lineup = build_current_lineup(con, current_season, minutes_by_player)
    full, first_season = assemble(box, window, single, current_season, current_lineup)
    return full


def output_frame(full, current_season):
    import datetime
    asof = datetime.date.today().isoformat()
    out = pd.DataFrame({
        "player_id": full["player_id"].astype("int64"),
        "player_name": full["player_name"].astype(str),
        "team_abbreviation": full["team_abbreviation"].astype(str),
        "_season": full["_season"].astype(str),
        "season_end_year": full["season_end_year"].astype("int32"),
        "asof_date": asof,
        "gp": full["gp"].astype("int64"),
        "minutes": full["minutes"].astype(float),
        "possessions": full["possessions"].astype(float),
        "floorprint": full["floorprint"].astype(float),
        "floorprint_offense": full["floorprint_offense"].astype(float),
        "floorprint_defense": full["floorprint_defense"].astype(float),
        "floorprint_box": full["floorprint_box"].astype(float),
        "floorprint_box_offense": full["floorprint_box_offense"].astype(float),
        "floorprint_box_defense": full["floorprint_box_defense"].astype(float),
        "floorprint_lineup": full["floorprint_lineup"].astype(float),
        "lineup_component_source": full["lineup_component_source"].astype(str),
        "box_reliability": full["box_reliability"].astype(float),
        "lineup_reliability": full["lineup_reliability"].astype(float),
        "minutes_reliability": full["minutes_reliability"].astype(float),
        "prior_floorprint": full["prior_floorprint"].astype(float),
        "target_rapm": full["target_rapm"].astype(float),
        "target_rapm_se": full["target_rapm_se"].astype(float),
        "garbage_minutes_pct": full["garbage_minutes_pct"].astype(float),
        "is_current": full["is_current"].astype(bool),
        "model_version": MODEL_VERSION,
    })
    return out


def main() -> None:
    from shared import store
    base = artifact_dir()
    box, window, single, positions = load_artifacts(base)
    from shared.tools._core import current_season
    season = current_season() or "2026-27"
    con = store.connect(read_only=False)
    try:
        full = build_frame(box, window, single, positions, con, season)
        out = output_frame(full, season)
        con.register("out", out)
        con.execute(f"CREATE OR REPLACE TABLE {TABLE} AS SELECT *, "
                    "'derived:floorprint' AS _source, "
                    "CAST(current_timestamp AS VARCHAR) AS _fetched_at, "
                    "'player:' || CAST(player_id AS VARCHAR) AS _entity "
                    "FROM out")
        rows = con.execute(f"SELECT count(*) FROM {TABLE}").fetchone()[0]
    finally:
        con.close()
    print(f"{TABLE}: {rows} rows materialized, model_version={MODEL_VERSION}")


if __name__ == "__main__":
    main()
