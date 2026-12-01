import sys
import math
from typing import Any

from langchain_core.tools import tool
from ..league._helpers import _warehouse_tables


def _pkg():
    return sys.modules[__package__]


BOX = [
    ("PTS", "PTS36"), ("REB", "REB36"), ("AST", "AST36"), ("STL", "STL36"),
    ("BLK", "BLK36"), ("FG3A", "FG3A36"), ("FTA", "FTA36"), ("TOV", "TOV36"),
]
PCTS = ["FG3_PCT", "FT_PCT"]
ADVS = ["USG_PCT", "TS_PCT", "AST_PCT", "TM_TOV_PCT", "PIE", "OFF_RATING", "DEF_RATING", "NET_RATING"]
LABELS = {
    "PTS36": "scoring volume (PTS/36)",
    "REB36": "rebounding (REB/36)",
    "AST36": "playmaking (AST/36)",
    "STL36": "steals (STL/36)",
    "BLK36": "blocks (BLK/36)",
    "FG3A36": "three-point volume (3PA/36)",
    "FTA36": "foul drawing (FTA/36)",
    "TOV36": "turnovers (TOV/36)",
    "FG3_PCT": "three-point efficiency",
    "FT_PCT": "free-throw efficiency",
    "USG_PCT": "usage rate",
    "TS_PCT": "true shooting",
    "AST_PCT": "assist rate",
    "TM_TOV_PCT": "turnover rate",
    "PIE": "player impact estimate",
    "OFF_RATING": "offensive rating",
    "DEF_RATING": "defensive rating",
    "NET_RATING": "net rating",
}


def _comps_archetype(feats: dict[str, Any]) -> str:
    def _f(key: str) -> float | None:
        try:
            v = feats.get(key)
            if v is None:
                return None
            out = float(v)
            return out if math.isfinite(out) else None
        except (TypeError, ValueError):
            return None

    usg = _f("USG_PCT")
    if usg is not None and usg <= 1:
        usg *= 100
    ap = _f("AST_PCT")
    if ap is not None and ap <= 1:
        ap *= 100
    ts = _f("TS_PCT")
    if ts is not None and ts > 1:
        ts /= 100
    ast36, reb36, blk36, fg3a36, pts36 = _f("AST36"), _f("REB36"), _f("BLK36"), _f("FG3A36"), _f("PTS36")
    if usg is not None and usg >= 30 and ast36 is not None and ast36 >= 7:
        return "high-usage creator"
    if usg is not None and usg >= 30:
        return "high-usage scorer"
    if ap is not None and ap >= 32:
        return "floor general"
    if ast36 is not None and ast36 >= 7.5:
        return "playmaker"
    if reb36 is not None and reb36 >= 11:
        if blk36 is not None and blk36 >= 1.8:
            return "rim protector"
        if ts is not None and ts >= 0.60:
            return "rim-running big"
        return "rebounding big"
    if fg3a36 is not None and fg3a36 >= 8:
        return "movement shooter"
    if usg is not None and usg >= 25:
        return "secondary creator"
    if pts36 is not None and pts36 >= 24:
        return "volume scorer"
    return "rotation player"


def _comps_mins(v: object) -> float | None:
    import math

    m = _pkg()._num(v)
    if m is not None:
        return m if math.isfinite(m) else None
    s = str(v or "").strip()
    if ":" in s:
        try:
            mm, ss = s.split(":")[:2]
            out = float(mm) + float(ss) / 60
            return out if math.isfinite(out) else None
        except (TypeError, ValueError):
            return None
    return None


def _pool_from_leaders(leaders, adv, use_adv):
    pkg = _pkg()
    adv_by_id = {str(r.get("PLAYER_ID")): r for r in adv if isinstance(r, dict) and r.get("PLAYER_ID") is not None}
    pool = []
    for row in leaders:
        if not isinstance(row, dict):
            continue
        total_min = pkg._num(row.get("MIN"))
        if total_min is None or total_min < 400:
            continue
        feats = {}
        for col, feat in BOX:
            v = pkg._num(row.get(col))
            feats[feat] = 36 * v / total_min if v is not None else None
        for feat in PCTS:
            feats[feat] = pkg._num(row.get(feat))
        arow = adv_by_id.get(str(row.get("PLAYER_ID")), {})
        for feat in ADVS:
            feats[feat] = pkg._num(arow.get(feat)) if use_adv else None
        try:
            entry_pid = int(row.get("PLAYER_ID"))
        except (TypeError, ValueError):
            continue
        pool.append({"sid": str(row.get("PLAYER_ID")), "pid": entry_pid, "name": row.get("PLAYER"), "team": row.get("TEAM"), "feats": feats})
    return pool


def _pool_from_gamelogs(season):
    pkg = _pkg()
    try:
        games = pkg._read_df(
            "SELECT Player_ID, MIN, PTS, REB, AST, STL, BLK, TOV, FG3M, FG3A, FTM, FTA, FG3_PCT, FT_PCT "
            "FROM silver_player_gamelogs WHERE _season = ? AND " + pkg.canonical_gamelog_sql(),
            [season],
        )
    except Exception:
        games = []
    by_pid: dict[str, list[dict[str, Any]]] = {}
    for g in games:
        if isinstance(g, dict) and g.get("Player_ID") is not None:
            by_pid.setdefault(str(g.get("Player_ID")), []).append(g)
    pool = []
    for pid_key, gs in by_pid.items():
        feats = _gamelog_feats(gs)
        if feats is None:
            continue
        try:
            entry_pid = int(pid_key)
        except (TypeError, ValueError):
            continue
        pool.append({"sid": str(entry_pid), "pid": entry_pid, "name": None, "team": None, "feats": feats})
    return pool


def _gamelog_feats(gs):
    pkg = _pkg()
    if len(gs) < 10:
        return None
    mins = [m for m in (_comps_mins(g.get("MIN")) for g in gs) if m is not None]
    if not mins or sum(mins) < 400:
        return None
    avg_min = sum(mins) / len(mins)
    feats: dict[str, float | None] = {}
    for col, feat in BOX:
        vals = [v for v in (pkg._num(g.get(col)) for g in gs) if v is not None]
        feats[feat] = 36 * (sum(vals) / len(vals)) / avg_min if vals else None
    for feat, make_col, att_col in (("FG3_PCT", "FG3M", "FG3A"), ("FT_PCT", "FTM", "FTA")):
        makes = 0.0
        attempts = 0.0
        for g in gs:
            make, att = pkg._num(g.get(make_col)), pkg._num(g.get(att_col))
            if make is not None and att is not None:
                makes += make
                attempts += att
        feats[feat] = makes / attempts if attempts else None
    for feat in ADVS:
        feats[feat] = None
    return feats


def _comps_pool(season, leaders, adv):
    notes = "cross-era comps unavailable"
    use_adv = bool(adv)
    if leaders:
        pool = _pool_from_leaders(leaders, adv, use_adv)
        if not use_adv:
            notes += "; advanced metrics unavailable, box-score features only"
        return notes, pool
    pool = _pool_from_gamelogs(season)
    notes += "; leaders missing, estimated from gamelogs"
    return notes, pool


def _feature_stats(pool, features):
    import math

    stats = {}
    dropped = []
    for feat in features:
        vals = [e["feats"][feat] for e in pool
                if isinstance(e["feats"].get(feat), (int, float)) and math.isfinite(e["feats"][feat])]
        if len(vals) < 2:
            dropped.append(feat)
            continue
        mean = sum(vals) / len(vals)
        var = sum((v - mean) ** 2 for v in vals) / len(vals)
        if var <= 1e-12 * max(mean * mean, 1.0):
            dropped.append(feat)
            continue
        stats[feat] = (mean, math.sqrt(var))
    kept = [f for f in features if f in stats]
    return stats, kept, dropped


def _comp_row(e, dist, zvec, zt, kept, target, target_arch, pct_round, season):
    ze = zvec[e["sid"]]
    order = sorted(kept, key=lambda f: abs(zt[f] - ze[f]))[:3]
    drivers = []
    for feat in order:
        tv, cv = target["feats"].get(feat), e["feats"].get(feat)
        nd = 3 if feat in pct_round else 1
        try:
            fv_t = float(tv) if tv is not None else None
            t_round = round(fv_t, nd) if fv_t is not None and math.isfinite(fv_t) else None
        except (TypeError, ValueError):
            t_round = None
        try:
            fv_c = float(cv) if cv is not None else None
            c_round = round(fv_c, nd) if fv_c is not None and math.isfinite(fv_c) else None
        except (TypeError, ValueError):
            c_round = None
        drivers.append({"stat": LABELS[feat], "target": t_round, "comp": c_round})
    arch = _comps_archetype(e["feats"])
    return {
        "PLAYER": e["name"],
        "PLAYER_ID": e["pid"],
        "TEAM": e["team"],
        "season": season,
        "era": season,
        "similarity": round(100 / (1 + dist / 20), 1),
        "archetype": arch,
        "shared_archetype": arch == target_arch,
        "drivers": drivers,
    }


def _score_comp_candidates(pool, target, kept, stats, pct_round, season, k):
    import math

    zvec: dict[str, dict[str, float]] = {}
    for e in pool:
        zvec[e["sid"]] = {
            feat: ((e["feats"].get(feat) - stats[feat][0]) / stats[feat][1]
                   if isinstance(e["feats"].get(feat), (int, float)) and math.isfinite(e["feats"][feat]) else 0.0)
            for feat in kept
        }
    zt = zvec[target["sid"]]
    corrupted = {e["sid"] for e in pool
                 if any(isinstance(e["feats"].get(f), (int, float)) and not math.isfinite(e["feats"][f])
                        for f in kept)}
    seen: set[str] = set()
    candidates = []
    for e in pool:
        if e["sid"] == target["sid"] or e["sid"] in corrupted or e["sid"] in seen:
            continue
        seen.add(e["sid"])
        candidates.append((math.sqrt(sum((zt[f] - zvec[e["sid"]][f]) ** 2 for f in kept)), e))
    scored = sorted(candidates, key=lambda t: (t[0], str(t[1]["sid"])))
    target_arch = _comps_archetype(target["feats"])
    rows = [_comp_row(e, dist, zvec, zt, kept, target, target_arch, pct_round, season) for dist, e in scored[:k]]
    return target_arch, rows


@tool(description="Nearest statistical neighbors by per-36 + advanced shape. Same-season only.")
def get_comps(player_id: str | int, season: str | None = None, k: int = 5) -> dict[str, Any]:
    from .._core import InvalidSeasonError, clamp_season

    pkg = _pkg()
    try:
        season = clamp_season(pkg.resolve_season(season))
    except InvalidSeasonError as exc:
        return {"tool": "get_comps", "ok": False, "error": str(exc)}
    try:
        k = max(1, min(int(k or 5), 15))
    except (TypeError, ValueError):
        k = 5
    try:
        pid = pkg.coerce_player_id(player_id)
    except ValueError as exc:
        return {"tool": "get_comps", "ok": False, "error": str(exc)}

    try:
        leaders = pkg._read_df("SELECT * FROM silver_leaders_pts WHERE _season = ?", [season])
    except Exception:
        leaders = []
    try:
        adv = pkg._read_df("SELECT * FROM silver_advanced WHERE _season = ?", [season])
    except Exception:
        adv = []

    notes, pool = _comps_pool(season, leaders, adv)
    if not pool:
        return {"tool": "get_comps", "ok": False, "error": f"no player stat profiles for season {season}"}
    target = next((e for e in pool if e["sid"] == str(pid)), None)
    if target is None:
        try:
            from nba_api.stats.static import players as _players

            tname = next((p.get("full_name", str(player_id)) for p in _players.get_players() if str(p.get("id")) == str(pid)), str(player_id))
        except Exception:
            tname = str(player_id)
        return {"tool": "get_comps", "ok": False, "error": f"no stat profile for {tname} in {season}"}

    features = [f for _, f in BOX] + PCTS + (ADVS if bool(adv) else [])
    stats, kept, dropped = _feature_stats(pool, features)
    if not kept:
        return {"tool": "get_comps", "ok": False, "error": f"no comparable features for season {season}"}
    pct_round = {f for f in kept if f.endswith("_PCT")}
    target_arch, rows = _score_comp_candidates(pool, target, kept, stats, pct_round, season, k)
    return {
        "tool": "get_comps",
        "ok": True,
        "player": {"name": target["name"], "id": pid, "season": season, "archetype": target_arch},
        "rows": rows,
        "meta": {
            "source": "warehouse",
            "season": season,
            **pkg.store.warehouse_identity(),
            "features": kept,
            "candidates": len(pool),
            "dropped_features": dropped,
            "similarity": "100/(1+d/20); d = standardized Euclidean distance over kept features",
            "notes": notes,
        },
    }


_ERA_COUNTING = [
    ("pts", "PTS36"), ("reb", "REB36"), ("ast", "AST36"), ("stl", "STL36"),
    ("blk", "BLK36"), ("tov", "TOV36"), ("fg3a", "FG3A36"), ("fta", "FTA36"),
]
_ERA_RATES = ["FG3_PCT", "FT_PCT", "TS_PCT", "USG_PCT", "PIE"]
_ERA_FEATURES = [f for _, f in _ERA_COUNTING] + _ERA_RATES


def _era_feats(row: dict[str, Any]) -> dict[str, Any]:
    pkg = _pkg()
    minutes = pkg._num(row.get("min"))
    feats: dict[str, Any] = {}
    for col, feat in _ERA_COUNTING:
        v = pkg._num(row.get(col))
        feats[feat] = 36 * v / minutes if (v is not None and minutes) else None
    for col, feat in (
        ("fg3_pct", "FG3_PCT"), ("ft_pct", "FT_PCT"), ("ts_pct", "TS_PCT"),
        ("usg_pct", "USG_PCT"), ("pie", "PIE"),
    ):
        feats[feat] = pkg._num(row.get(col))
    return feats


def _era_qualified(gp: Any, min_pg: Any) -> bool:
    try:
        return float(gp) >= 25 and float(gp) * float(min_pg) >= 500
    except (TypeError, ValueError):
        return False


def _era_pool(con, start_season: str | None, end_season: str | None) -> list[dict[str, Any]]:
    where = "gp >= 25 AND gp * min >= 500"
    params: list[Any] = []
    if start_season:
        where += " AND _season >= ?"
        params.append(start_season)
    if end_season:
        where += " AND _season <= ?"
        params.append(end_season)
    frame = con.execute(
        f"SELECT player_id, player_name, team_abbreviation, _season, age, gp, min, "
        f"pts, reb, ast, stl, blk, tov, fg3a, fta, fg3_pct, ft_pct, ts_pct, usg_pct, pie "
        f"FROM silver_hist_player_seasons WHERE {where}", params).fetchdf()
    pool: list[dict[str, Any]] = []
    for row in frame.to_dict(orient="records"):
        feats = _era_feats(row)
        if all(feats[f] is not None for f in _ERA_COUNTING_FEATURES_REQUIRED):
            pool.append({
                "sid": f"{row['player_id']}:{row['_season']}",
                "pid": row["player_id"],
                "name": row["player_name"],
                "team": row["team_abbreviation"],
                "season": row["_season"],
                "age": row["age"],
                "feats": feats,
            })
    return pool


_ERA_COUNTING_FEATURES_REQUIRED = ["PTS36", "REB36", "AST36"]


def _era_season_stats(pool: list[dict[str, Any]], features: list[str]) -> dict[str, dict[str, tuple[float, float]]]:
    import math

    by_season: dict[str, dict[str, list[float]]] = {}
    for e in pool:
        slot = by_season.setdefault(e["season"], {f: [] for f in features})
        for f in features:
            v = e["feats"].get(f)
            if isinstance(v, (int, float)):
                slot[f].append(float(v))
    stats: dict[str, dict[str, tuple[float, float]]] = {}
    for season, slots in by_season.items():
        per: dict[str, tuple[float, float]] = {}
        for f, vals in slots.items():
            if len(vals) >= 2:
                mean = sum(vals) / len(vals)
                var = sum((v - mean) ** 2 for v in vals) / len(vals)
                if var > 1e-12 * max(mean * mean, 1.0):
                    per[f] = (mean, math.sqrt(var))
        stats[season] = per
    return stats


def _era_z(e: dict[str, Any], stats: dict[str, dict[str, tuple[float, float]]], kept: list[str]) -> dict[str, float]:
    per = stats.get(e["season"], {})
    z: dict[str, float] = {}
    for f in kept:
        v = e["feats"].get(f)
        if isinstance(v, (int, float)) and f in per:
            mean, sd = per[f]
            z[f] = (float(v) - mean) / sd
        else:
            z[f] = 0.0
    return z


def _era_matrix(con, start_season: str | None, end_season: str | None):
    where = "gp >= 25 AND gp * min >= 500"
    params: list[Any] = []
    if start_season:
        where += " AND _season >= ?"
        params.append(start_season)
    if end_season:
        where += " AND _season <= ?"
        params.append(end_season)
    rows = con.execute(
        "SELECT player_id, player_name, team_abbreviation, _season, age, gp, min, "
        "pts, reb, ast, stl, blk, tov, fg3a, fta, fg3_pct, ft_pct, ts_pct, usg_pct, pie "
        f"FROM silver_hist_player_seasons WHERE {where}", params).fetchall()
    if not rows:
        return rows, None
    import numpy as np

    cols = list(zip(*rows))
    vals = np.array([cols[i] for i in range(5, 20)], dtype=float).T
    minutes = vals[:, 1]
    feats = np.empty((len(rows), len(_ERA_FEATURES)), dtype=float)
    feats[:, :8] = 36.0 * vals[:, 2:10] / minutes[:, None]
    feats[:, 8:] = vals[:, 10:]
    return rows, feats


def _era_fast_result(pkg, pid: int, season: str, k: int, start_season: str | None,
                     end_season: str | None, rows: list[tuple[Any, ...]], feats) -> dict[str, Any] | None:
    import math
    import numpy as np

    target_idx = next((i for i, row in enumerate(rows) if str(row[0]) == str(pid) and row[3] == season), None)
    if target_idx is None or feats is None:
        return None
    finite = np.isfinite(feats)
    feature_indexes = [i for i in range(len(_ERA_FEATURES)) if int(np.sum(finite[:, i])) >= 2]
    features = [_ERA_FEATURES[i] for i in feature_indexes]
    if not features:
        return {"tool": "get_era_comps", "ok": False, "error": "no comparable features across eras"}

    seasons = np.array([row[3] for row in rows])
    season_keys, inverse = np.unique(seasons, return_inverse=True)
    means = np.zeros_like(feats)
    sds = np.zeros_like(feats)
    stats_valid = np.zeros((len(rows), len(_ERA_FEATURES)), dtype=bool)
    for j in range(len(_ERA_FEATURES)):
        x = feats[:, j]
        valid = finite[:, j]
        counts = np.bincount(inverse[valid], minlength=len(season_keys)).astype(float)
        usable = counts >= 2
        sums = np.bincount(inverse[valid], weights=x[valid], minlength=len(season_keys))
        season_means = np.zeros(len(season_keys), dtype=float)
        season_means[usable] = sums[usable] / counts[usable]
        row_means = season_means[inverse]
        dev = np.where(valid, x - row_means, 0.0)
        sq = np.bincount(inverse, weights=dev * dev, minlength=len(season_keys))
        var = np.zeros(len(season_keys), dtype=float)
        var[usable] = sq[usable] / counts[usable]
        valid_var = usable & (var > 1e-12 * np.maximum(season_means * season_means, 1.0))
        season_sds = np.zeros(len(season_keys), dtype=float)
        season_sds[valid_var] = np.sqrt(var[valid_var])
        means[:, j] = row_means
        sds[:, j] = season_sds[inverse]
        stats_valid[:, j] = valid_var[inverse]

    target_numeric = finite[target_idx]
    kept_indexes = [i for i in feature_indexes if stats_valid[target_idx, i] or bool(target_numeric[i])]
    kept = [_ERA_FEATURES[i] for i in kept_indexes]
    if not kept:
        return {"tool": "get_era_comps", "ok": False, "error": "no comparable features across eras"}

    z = np.zeros_like(feats)
    for j in kept_indexes:
        valid = stats_valid[:, j] & finite[:, j]
        z[valid, j] = (feats[valid, j] - means[valid, j]) / sds[valid, j]
    zt = z[target_idx]
    same_player = np.array([str(row[0]) == str(pid) for row in rows], dtype=bool)
    diff = z[:, kept_indexes] - zt[kept_indexes]
    dist = np.sqrt(np.sum(diff * diff, axis=1))
    candidate_indexes = np.flatnonzero(~same_player)
    ordered = candidate_indexes[np.argsort(dist[candidate_indexes], kind="stable")]

    def _row_feats(i: int) -> dict[str, Any]:
        out = {}
        for j, feat in enumerate(_ERA_FEATURES):
            value = float(feats[i, j])
            out[feat] = value if math.isfinite(value) else (value if not math.isnan(value) else None)
        return out

    target_feats = _row_feats(target_idx)
    target_arch = _comps_archetype(target_feats)
    pct_round = {f for f in kept if f.endswith("_PCT")}
    out_rows = []
    for i in ordered[:k]:
        order = sorted(range(len(kept)), key=lambda pos: abs(zt[kept_indexes[pos]] - z[i, kept_indexes[pos]]))[:3]
        drivers = []
        candidate_feats = _row_feats(int(i))
        for pos in order:
            feat = kept[pos]
            nd = 3 if feat in pct_round else 1
            tv, cv = target_feats.get(feat), candidate_feats.get(feat)
            drivers.append({
                "stat": LABELS.get(feat, feat),
                "target": round(float(tv), nd) if isinstance(tv, (int, float)) else None,
                "comp": round(float(cv), nd) if isinstance(cv, (int, float)) else None,
            })
        row = rows[int(i)]
        arch = _comps_archetype(candidate_feats)
        ze = z[int(i)]
        out_rows.append({
            "PLAYER": row[1],
            "PLAYER_ID": row[0],
            "TEAM": row[2],
            "season": row[3],
            "age": row[4],
            "similarity": round(100 / (1 + float(dist[int(i)]) / 20), 1),
            "archetype": arch,
            "shared_archetype": arch == target_arch,
            "drivers": drivers,
            "z": {f: round(float(ze[j]), 4) for f, j in zip(kept, kept_indexes)},
        })
    target = rows[target_idx]
    return {
        "tool": "get_era_comps",
        "ok": True,
        "qualified": True,
        "player": {"name": target[1], "id": pid, "season": season,
                   "archetype": target_arch,
                   "z": {f: round(float(zt[j]), 4) for f, j in zip(kept, kept_indexes)}},
        "rows": out_rows,
        "meta": {
            "source": "warehouse:silver_hist_player_seasons",
            "season": season,
            **pkg.store.warehouse_identity(),
            "window": [start_season, end_season],
            "features": kept,
            "feature_labels": {f: LABELS.get(f, f) for f in kept},
            "candidates": len(rows),
            "similarity": "100/(1+d/20); d = Euclidean distance over within-season z-scores",
            "normalization": "each feature standardized within its own season's qualified pool",
        },
    }


@tool(
    description="Cross-era statistical neighbors for one player's season. "
    "Compares the target season's per-36 box-score shape and efficiency "
    "profile against every qualified player-season in the warehouse "
    "(1996-97 onward), with each feature z-scored within its own season so "
    "the match is era-relative shape, not raw level. Optional start_season/"
    "end_season window (e.g. '2003-04' to '2010-11') narrows the candidate "
    "pool. Same-season-only comps live in get_comps."
)
def get_era_comps(player_id: str | int, season: str | None = None, k: int = 5,
                  start_season: str | None = None, end_season: str | None = None) -> dict[str, Any]:
    import math

    pkg = _pkg()
    season = pkg.resolve_season(season)
    try:
        k = max(1, min(int(k or 5), 15))
    except (TypeError, ValueError):
        k = 5
    try:
        pid = pkg.coerce_player_id(player_id)
    except ValueError as exc:
        return {"tool": "get_era_comps", "ok": False, "error": str(exc)}

    try:
        con = pkg.store.connect(read_only=True)
    except Exception as exc:
        return {"tool": "get_era_comps", "ok": False,
                "error": f"warehouse unavailable: {exc}"[:240]}
    try:
        tables = _warehouse_tables(con)
        if "silver_hist_player_seasons" not in tables:
            return {"tool": "get_era_comps", "ok": False,
                    "error": "silver_hist_player_seasons not loaded; era comps unavailable"}
        matrix_rows, matrix_feats = _era_matrix(con, start_season or None, end_season or None)
        fast = _era_fast_result(pkg, pid, season, k, start_season, end_season, matrix_rows, matrix_feats)
        if fast is not None:
            return fast
        pool = _era_pool(con, start_season or None, end_season or None)
        target = next((e for e in pool if str(e["pid"]) == str(pid) and e["season"] == season), None)
        if target is None:
            target_row = con.execute(
                "SELECT player_id, player_name, team_abbreviation, _season, age, gp, min, "
                "pts, reb, ast, stl, blk, tov, fg3a, fta, fg3_pct, ft_pct, ts_pct, usg_pct, pie "
                "FROM silver_hist_player_seasons WHERE player_id = ? AND _season = ?",
                [pid, season]).fetchone()
            if not target_row:
                span = con.execute("SELECT min(_season), max(_season) FROM silver_hist_player_seasons").fetchone()
                return {
                    "tool": "get_era_comps", "ok": False,
                    "error": (f"no qualifying season for player {pid} in {season}; "
                              f"era comps pool covers {span[0]} through {span[1]} with gp>=25 and gp*min>=500 total minutes"),
                }
            cols = ["player_id", "player_name", "team_abbreviation", "_season", "age", "gp", "min",
                    "pts", "reb", "ast", "stl", "blk", "tov", "fg3a", "fta",
                    "fg3_pct", "ft_pct", "ts_pct", "usg_pct", "pie"]
            row = dict(zip(cols, target_row))
            if not _era_qualified(row["gp"], row["min"]):
                qualifying = sorted({e["season"] for e in pool if str(e["pid"]) == str(pid)})
                return {
                    "tool": "get_era_comps",
                    "ok": True,
                    "qualified": False,
                    "player": {"name": row["player_name"], "id": pid, "season": season},
                    "rows": [],
                    "qualification": {
                        "gp": row["gp"],
                        "min_pg": round(float(row["min"]), 1) if isinstance(row["min"], (int, float)) else row["min"],
                        "total_min": round(float(row["gp"]) * float(row["min"]), 1) if isinstance(row["min"], (int, float)) and isinstance(row["gp"], (int, float)) else None,
                        "rule": "gp>=25 and gp*min>=500 total minutes",
                    },
                    "qualifying_seasons": qualifying,
                    "meta": {
                        "source": "warehouse:silver_hist_player_seasons",
                        "season": season,
                        "window": [start_season, end_season],
                    },
                }
            target = {"sid": f"{pid}:{season}", "pid": pid, "name": row["player_name"],
                      "team": row["team_abbreviation"], "season": season,
                      "age": row["age"], "feats": _era_feats(row)}
    finally:
        con.close()

    if not pool:
        return {"tool": "get_era_comps", "ok": False,
                "error": "era comps pool is empty"}

    features = [f for f in _ERA_FEATURES
                if sum(1 for e in pool if isinstance(e["feats"].get(f), (int, float))) >= 2]
    if not features:
        return {"tool": "get_era_comps", "ok": False,
                "error": "no comparable features across eras"}
    stats = _era_season_stats(pool, features)
    kept = [f for f in features
            if f in stats.get(target["season"], {}) or isinstance(target["feats"].get(f), (int, float))]
    if not kept:
        return {"tool": "get_era_comps", "ok": False,
                "error": "no comparable features across eras"}

    zt = _era_z(target, stats, kept)
    scored = []
    for e in pool:
        if str(e["pid"]) == str(pid):
            continue
        ze = _era_z(e, stats, kept)
        dist = math.sqrt(sum((zt[f] - ze[f]) ** 2 for f in kept))
        scored.append((dist, e, ze))
    scored.sort(key=lambda t: t[0])

    pct_round = {f for f in kept if f.endswith("_PCT")}
    target_arch = _comps_archetype(target["feats"])
    rows = []
    for dist, e, ze in scored[:k]:
        order = sorted(kept, key=lambda f: abs(zt[f] - ze[f]))[:3]
        drivers = []
        for feat in order:
            nd = 3 if feat in pct_round else 1
            tv, cv = target["feats"].get(feat), e["feats"].get(feat)
            drivers.append({
                "stat": LABELS.get(feat, feat),
                "target": round(float(tv), nd) if isinstance(tv, (int, float)) else None,
                "comp": round(float(cv), nd) if isinstance(cv, (int, float)) else None,
            })
        arch = _comps_archetype(e["feats"])
        rows.append({
            "PLAYER": e["name"],
            "PLAYER_ID": e["pid"],
            "TEAM": e["team"],
            "season": e["season"],
            "age": e["age"],
            "similarity": round(100 / (1 + dist / 20), 1),
            "archetype": arch,
            "shared_archetype": arch == target_arch,
            "drivers": drivers,
            "z": {f: round(ze[f], 4) for f in kept},
        })
    return {
        "tool": "get_era_comps",
        "ok": True,
        "qualified": True,
        "player": {"name": target["name"], "id": pid, "season": season,
                   "archetype": target_arch,
                   "z": {f: round(zt[f], 4) for f in kept}},
        "rows": rows,
        "meta": {
            "source": "warehouse:silver_hist_player_seasons",
            "season": season,
            **pkg.store.warehouse_identity(),
            "window": [start_season, end_season],
            "features": kept,
            "feature_labels": {f: LABELS.get(f, f) for f in kept},
            "candidates": len(pool),
            "similarity": "100/(1+d/20); d = Euclidean distance over within-season z-scores",
            "normalization": "each feature standardized within its own season's qualified pool",
        },
    }
