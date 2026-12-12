
import math
from typing import Any

from langchain_core.tools import tool

from .. import store
from ._core import clamp_season, resolve_season, season_static
from .award_results import normalize_award
from .league._helpers import _warehouse_tables

PROJECTION_SPECS: dict[str, dict[str, Any]] = {
    "MVP": {
        "components": [("ppg", 0.35, 1), ("team_win_pct", 0.20, 1), ("net_rating", 0.15, 1),
                       ("apg", 0.15, 1), ("rpg", 0.15, 1)],
        "qualification": {"min_gp": 20, "min_minutes": 500},
    },
    "DPOY": {
        "components": [("bpg", 0.30, 1), ("spg", 0.20, 1), ("def_rating", 0.20, -1),
                       ("dreb_pg", 0.15, 1), ("team_opp_ppg", 0.15, -1)],
        "qualification": {"min_gp": 20, "min_minutes": 500},
    },
    "ROY": {
        "components": [("ppg", 0.40, 1), ("eff_pg", 0.25, 1), ("apg", 0.20, 1), ("rpg", 0.15, 1)],
        "qualification": {"min_gp": 20, "min_minutes": 300, "max_age": 21},
        "proxy_caveat": "warehouse has no rookie flag; candidates limited to age <= 21 as a rookie proxy",
    },
    "6MOY": {
        "components": [("ppg", 0.40, 1), ("ts_pct", 0.25, 1), ("eff_pg", 0.20, 1), ("apg", 0.15, 1)],
        "qualification": {"min_gp": 20, "min_minutes": 400, "max_mpg": 30.0},
        "proxy_caveat": "warehouse has no starter/bench split; candidates limited to under 30.0 MPG as a bench-adjacent proxy",
    },
    "MIP": {
        "components": [("ppg_delta", 0.45, 1), ("eff_pg_delta", 0.25, 1),
                       ("apg_delta", 0.15, 1), ("rpg_delta", 0.15, 1)],
        "qualification": {"min_gp": 20, "min_minutes": 400},
        "prior_qualification": {"min_gp": 20, "min_minutes": 400},
    },
}

FEATURE_LABELS = {
    "ppg": "PPG", "apg": "APG", "rpg": "RPG", "bpg": "BPG", "spg": "SPG", "dreb_pg": "DREB/G",
    "eff_pg": "EFF/G", "ts_pct": "TS%", "net_rating": "net rating", "def_rating": "DEF rating",
    "team_win_pct": "team win%", "team_opp_ppg": "opp PPG",
    "ppg_delta": "PPG jump", "eff_pg_delta": "EFF/G jump", "apg_delta": "APG jump", "rpg_delta": "RPG jump",
}

_PERCENT_FEATURES = {"ts_pct", "team_win_pct"}

STANDINGS_FIELDS = ("team_id", "wins", "losses", "opp_points_pg")

STANDINGS_SOURCES: tuple[dict[str, str], ...] = (
    {"table": "silver_standings", "coverage": "current",
     "team_id": "TeamID", "wins": "WINS", "losses": "LOSSES",
     "opp_points_pg": "OppPointsPG"},
    {"table": "silver_hist_standings", "coverage": "historical",
     "team_id": "team_id", "wins": "wins", "losses": "losses",
     "opp_points_pg": "opp_points_pg"},
)

class StandingsUnavailable(Exception):
    pass

def _standings_for(season: str) -> dict[str, str]:
    con = store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        present = [s for s in STANDINGS_SOURCES if s["table"] in tables]
        for source in present:
            covered = con.execute(
                f'SELECT 1 FROM {source["table"]} WHERE _season = ? LIMIT 1',
                [season]).fetchone()
            if not covered:
                continue
            columns = {r[1] for r in con.execute(
                f'PRAGMA table_info({source["table"]})').fetchall()}
            for field in STANDINGS_FIELDS:
                if source[field] not in columns:
                    raise StandingsUnavailable(
                        f"{source['table']} carries no {source[field]} column, "
                        f"which {season} team context needs")
            return source
        named = " or ".join(s["table"] for s in present) or "no standings table"
        raise StandingsUnavailable(f"no standings for season {season} in {named}")
    finally:
        con.close()

def _finite(value: object) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None

def _population_spread(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    mean = math.fsum(values) / len(values)
    return math.sqrt(math.fsum((v - mean) ** 2 for v in values) / len(values))

def _round_val(key: str, value: object) -> float:
    return round(float(value or 0), 3) if key in _PERCENT_FEATURES else round(float(value or 0), 1)

def _prose_val(key: str, value: object) -> float:
    number = float(value or 0)
    if FEATURE_LABELS.get(key, "").endswith("%") and abs(number) <= 1:
        return round(number * 100, 1)
    return _round_val(key, value)

def _formula(spec: dict[str, Any]) -> str:
    out = ""
    for i, (feat, weight, sign) in enumerate(spec["components"]):
        tag = f"{weight:g}*z({FEATURE_LABELS.get(feat, feat)})"
        if i == 0:
            out = f"-{tag}" if sign < 0 else tag
        else:
            out += f" - {tag}" if sign < 0 else f" + {tag}"
    return out

def _qualification_text(qual: dict[str, Any]) -> str:
    parts = []
    if "min_gp" in qual:
        parts.append(f"GP>={qual['min_gp']}")
    if "min_minutes" in qual:
        parts.append(f"MIN>={qual['min_minutes']}")
    if "max_age" in qual:
        parts.append(f"AGE<={qual['max_age']}")
    if "max_mpg" in qual:
        parts.append(f"MPG<={qual['max_mpg']}")
    return ", ".join(parts)

def _effective_qualification(pool: list[dict[str, Any]], qual: dict[str, Any], season: str) -> tuple[dict[str, Any], bool]:
    effective = dict(qual)
    if season_static(season) or not qual:
        return effective, False
    max_gp = 0
    for row in pool:
        try:
            max_gp = max(max_gp, int(row.get("gp") or 0))
        except (TypeError, ValueError):
            continue
    if max_gp <= 0:
        return effective, False
    scaled_games = max(1, math.ceil(max_gp * 0.5))
    if "min_gp" in effective:
        effective["min_gp"] = min(int(effective["min_gp"]), scaled_games)
    if "min_minutes" in effective:
        full_minutes = float(effective["min_minutes"])
        if qual.get("min_gp"):
            minutes = math.ceil(float(effective.get("min_gp", scaled_games)) * full_minutes / float(qual["min_gp"]))
        else:
            minutes = math.ceil(full_minutes * max_gp / 82)
        effective["min_minutes"] = min(int(effective["min_minutes"]), minutes)
    return effective, effective != dict(qual)

def _missing_table() -> str | None:
    try:
        con = store.connect(read_only=True)
    except Exception:
        return None
    try:
        tables = _warehouse_tables(con)
    finally:
        con.close()
    for table in ("silver_leaders_pts", "silver_advanced"):
        if table not in tables:
            return table
    return None

def _pool(season: str) -> list[dict[str, Any]]:
    season = resolve_season(season, table="silver_leaders_pts")
    season = clamp_season(season, table="silver_leaders_pts")
    source = _standings_for(str(season))
    impact_present = "silver_player_impact" in store.tables()
    impact_select = (
        "i.floorprint, i.floorprint_offense, i.floorprint_defense, "
        "i.floorprint_box, i.floorprint_lineup, i.lineup_reliability, "
        "i.lineup_component_source"
        if impact_present else
        "CAST(NULL AS DOUBLE) AS floorprint, CAST(NULL AS DOUBLE) AS floorprint_offense, "
        "CAST(NULL AS DOUBLE) AS floorprint_defense, CAST(NULL AS DOUBLE) AS floorprint_box, "
        "CAST(NULL AS DOUBLE) AS floorprint_lineup, CAST(NULL AS DOUBLE) AS lineup_reliability, "
        "CAST(NULL AS VARCHAR) AS lineup_component_source"
    )
    impact_join = (
        "LEFT JOIN silver_player_impact i "
        "ON CAST(i.player_id AS VARCHAR) = CAST(l.PLAYER_ID AS VARCHAR) "
        "AND i._season = l._season"
        if impact_present else ""
    )
    return store._read_df(
        f"""SELECT l.PLAYER_ID AS player_id, l.PLAYER AS player, l.TEAM AS team,
        l.GP AS gp, l.MIN AS mins,
        l.PTS * 1.0 / NULLIF(l.GP, 0) AS ppg,
        l.REB * 1.0 / NULLIF(l.GP, 0) AS rpg,
        l.AST * 1.0 / NULLIF(l.GP, 0) AS apg,
        l.STL * 1.0 / NULLIF(l.GP, 0) AS spg,
        l.BLK * 1.0 / NULLIF(l.GP, 0) AS bpg,
        l.DREB * 1.0 / NULLIF(l.GP, 0) AS dreb_pg,
        l.EFF * 1.0 / NULLIF(l.GP, 0) AS eff_pg,
        l.MIN * 1.0 / NULLIF(l.GP, 0) AS mpg,
        a.AGE AS age, a.TS_PCT AS ts_pct,
        a.NET_RATING AS net_rating, a.DEF_RATING AS def_rating,
        s.{source["wins"]} * 1.0 /
        NULLIF(s.{source["wins"]} + s.{source["losses"]}, 0) AS team_win_pct,
        s.{source["opp_points_pg"]} AS team_opp_ppg,
        {impact_select}
        FROM silver_leaders_pts l
        LEFT JOIN silver_advanced a
        ON CAST(a.PLAYER_ID AS VARCHAR) = CAST(l.PLAYER_ID AS VARCHAR)
        AND a._season = l._season
        LEFT JOIN {source["table"]} s
        ON s.{source["team_id"]} = l.TEAM_ID AND s._season = l._season
        {impact_join}
        WHERE l._season = ?""",
        [season],
    )

def _prior_season_slug(season: str) -> str | None:
    try:
        start = int(str(season)[:4]) - 1
    except (TypeError, ValueError):
        return None
    return f"{start}-{(start + 1) % 100:02d}"

def _prior_baselines(season: str) -> dict[Any, dict[str, Any]]:
    prior = _prior_season_slug(season)
    if prior is None:
        return {}
    rows = store._read_df(
        """SELECT PLAYER_ID AS player_id,
        SUM(GP) AS prior_gp, SUM(MIN) AS prior_mins,
        SUM(PTS) * 1.0 / NULLIF(SUM(GP), 0) AS prior_ppg,
        SUM(REB) * 1.0 / NULLIF(SUM(GP), 0) AS prior_rpg,
        SUM(AST) * 1.0 / NULLIF(SUM(GP), 0) AS prior_apg,
        SUM(EFF) * 1.0 / NULLIF(SUM(GP), 0) AS prior_eff_pg
        FROM silver_leaders_pts
        WHERE _season = ?
        GROUP BY PLAYER_ID""",
        [prior],
    )
    return {row.get("player_id"): row for row in rows}

def _mip_pool(season: str, spec: dict[str, Any]) -> list[dict[str, Any]]:
    pool = _pool(season)
    baselines = _prior_baselines(str(season))
    prior_qual = spec.get("prior_qualification", {})
    for row in pool:
        baseline = baselines.get(row.get("player_id"))
        if not baseline:
            continue
        if (baseline.get("prior_gp") or 0) < prior_qual.get("min_gp", 0):
            continue
        if (baseline.get("prior_mins") or 0) < prior_qual.get("min_minutes", 0):
            continue
        for feature in ("ppg", "eff_pg", "apg", "rpg"):
            current = _finite(row.get(feature))
            previous = _finite(baseline.get(f"prior_{feature}"))
            if current is not None and previous is not None:
                row[f"{feature}_delta"] = current - previous
    return pool

@tool(description='Award race top 5 for MVP/DPOY/ROY/6MOY/MIP.\n\nThe formula is computed from warehouse stats only and listed in meta.')
def get_award_race(award: str, season: str | None = None) -> dict[str, Any]:
    canon = normalize_award(award)
    if canon is None or canon not in PROJECTION_SPECS:
        valid = ", ".join(sorted(PROJECTION_SPECS))
        return {"tool": "get_award_race", "ok": False, "rows": {},
                "meta": {}, "error": f"unknown award '{award}'; valid awards: {valid}"}
    season = resolve_season(season, table="silver_leaders_pts")
    season = clamp_season(season, table="silver_leaders_pts")
    spec = PROJECTION_SPECS[canon]
    if spec.get("unavailable"):
        return {"tool": "get_award_race", "ok": False, "rows": {},
                "meta": {"award": canon, "season": season}, "error": spec["unavailable"]}
    missing = _missing_table()
    if missing:
        return {"tool": "get_award_race", "ok": False, "rows": {},
                "meta": {"award": canon, "season": season},
                "error": f"warehouse table missing: {missing}"}
    try:
        standings = _standings_for(str(season))
        pool = _mip_pool(str(season), spec) if canon == "MIP" else _pool(season)
    except StandingsUnavailable as exc:
        return {"tool": "get_award_race", "ok": False, "rows": {},
                "meta": {"award": canon, "season": season},
                "error": str(exc)}
    except Exception as exc:
        return {"tool": "get_award_race", "ok": False, "rows": {},
                "meta": {"award": canon, "season": season},
                "error": f"warehouse read failed: {str(exc)[:120]}"}
    if not pool:
        return {"tool": "get_award_race", "ok": False, "rows": {}, "state": "empty",
                "meta": {"award": canon, "season": season},
                "error": f"no rows for season {season}"}
    qual = spec.get("qualification", {})
    effective_qual, prorated = _effective_qualification(pool, qual, str(season))
    comps = spec["components"]
    eligible, unscored = _eligible_pool(pool, effective_qual, comps)
    if not eligible:
        error = f"no qualified candidates for {canon} in season {season}"
        if unscored:
            gaps = ", ".join(f"{FEATURE_LABELS.get(feat, feat)} ({count} players)"
                             for feat, count in sorted(unscored.items()))
            error += f"; the warehouse holds no value for {gaps}"
        return {"tool": "get_award_race", "ok": False, "rows": {}, "state": "empty",
                "meta": {"award": canon, "season": season}, "error": error}
    candidates, means, bests, signs = _ranked_candidates(eligible, comps)
    meta: dict[str, Any] = {
        "award": canon, "season": season, "formula": _formula(spec),
        "qualification": _qualification_text(effective_qual),
        "standings_coverage": standings["coverage"],
        "qualified_pool": len(eligible),
        "components": [{"feature": feat, "weight": weight,
                        "direction": "higher-is-better" if sign > 0 else "lower-is-better"}
                       for feat, weight, sign in comps],
        "source": "warehouse (nba_api)",
        "method": (("weighted sum of within-qualified-pool population z-scores over "
                    "prior-season baseline deltas; higher composite score ranks first")
                   if canon == "MIP" else
                   ("weighted sum of within-qualified-pool population z-scores; "
                    "higher composite score ranks first")),
        "method_kind": "derived",
        "score_unit": "weighted_z_score",
        "score_definition": ("dimensionless model score; not points, probability, "
                             "vote share, or an official award result"),
        "results_tool": "get_award_results",
        "advanced_metrics": "EPM/LEBRON/DARKO/RAPTOR not in warehouse; not fabricated",
    }
    if prorated:
        effective_text = _qualification_text(effective_qual)
        full_text = _qualification_text(qual)
        meta["full_season_qualification"] = full_text
        meta["qualification_note"] = f"Early-season gates: {effective_text} (full-season gates: {full_text})"
        meta["qualification_basis"] = ("in-season gates scale to half the maximum games played "
                                       "and preserve each award's minutes-per-game rate")
    if canon == "MIP":
        meta["prior_season"] = _prior_season_slug(str(season))
        meta["prior_baseline_qualification"] = _qualification_text(spec.get("prior_qualification", {}))
    if spec.get("proxy_caveat"):
        meta["proxy_caveat"] = spec["proxy_caveat"]
    notes: list[str] = []
    if len(eligible) == 1:
        meta["single_candidate_pool"] = True
        notes.append(f"only one player qualifies for {canon} in {season}, so "
                     "there is no comparison pool: every z-score is zero and "
                     "the score ranks nothing")
    if season_static(season):

        meta["season_complete"] = True
        notes.append(f"{season} is complete. These are formula-based "
                     f"statistical candidates from final stats; the "
                     f"dataset does not record the actual award "
                     f"outcome, so present them as model picks, not "
                     f"a live race or official result.")
    if notes:
        meta["note"] = " ".join(notes)
    return {"tool": "get_award_race", "ok": True,
            "rows": {"candidates": candidates}, "meta": meta}

def _eligible_pool(pool: list[dict[str, Any]], qual: dict[str, Any], comps: list[tuple[str, float, int]]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    eligible = []
    unscored: dict[str, int] = {}
    for row in pool:
        try:
            gp = row.get("gp") or 0
            mins = row.get("mins") or 0
            if gp < qual.get("min_gp", 0) or mins < qual.get("min_minutes", 0):
                continue
            if "max_age" in qual and (row.get("age") is None
                                      or float(row["age"]) > qual["max_age"]):
                continue
            if "max_mpg" in qual and (row.get("mpg") is None
                                      or float(row["mpg"]) > qual["max_mpg"]):
                continue
            missing = [feat for feat, _, _ in comps
                       if _finite(row.get(feat)) is None]
            if missing:
                for feat in missing:
                    unscored[feat] = unscored.get(feat, 0) + 1
                continue
        except (TypeError, ValueError):
            continue
        eligible.append(row)
    return eligible, unscored

def _ranked_candidates(eligible: list[dict[str, Any]], comps: list[tuple[str, float, int]]) -> tuple[list[dict[str, Any]], dict[str, float], dict[str, float], dict[str, int]]:
    means, stds, bests = {}, {}, {}
    signs = {feat: sign for feat, _, sign in comps}
    for feat, _, _ in comps:
        vals = [float(r[feat]) for r in eligible]
        means[feat] = math.fsum(vals) / len(vals)
        stds[feat] = _population_spread(vals)
        bests[feat] = max(vals) if signs[feat] > 0 else min(vals)
    scored = []
    for row in eligible:
        contribs = []
        total = 0.0
        for feat, weight, sign in comps:
            std = stds[feat]
            z = 0.0 if std < 1e-9 else (float(row[feat]) - means[feat]) / std
            contrib = weight * sign * z
            total += contrib
            contribs.append((contrib, feat, z))
        contribs.sort(key=lambda t: t[0], reverse=True)
        scored.append((total, row, contribs))
    scored.sort(key=lambda t: t[0], reverse=True)
    candidates = []
    for rank, (total, row, contribs) in enumerate(scored[:5], 1):
        candidates.append(_candidate_row(rank, total, row, contribs, bests, signs, means))
    return candidates, means, bests, signs

def _candidate_row(rank: int, total: float, row: dict[str, Any], contribs: list[tuple[float, str, float]], bests: dict[str, float], signs: dict[str, int], means: dict[str, float]) -> dict[str, Any]:
    drivers = [{"stat": FEATURE_LABELS.get(feat, feat),
                "value": _round_val(feat, row[feat]),
                "z": round(z, 2)} for _, feat, z in contribs[:3]]
    leader = next((f for _, f, _ in contribs[:3]
                   if float(row[f]) == bests[f]), None)
    if leader is not None:
        case_for = (f"leads the pool in {FEATURE_LABELS.get(leader, leader)} "
                    f"at {_prose_val(leader, row[leader])}")
    else:
        top_feat, top_z = max(
            contribs, key=lambda t: signs[t[1]] * t[2])[1:3]
        case_for = (f"strongest edge is {FEATURE_LABELS.get(top_feat, top_feat)} "
                    f"at {_prose_val(top_feat, row[top_feat])} (z {top_z:+.2f})")
    weak_feat, weak_dz = min(
        ((feat, signs[feat] * z) for _, feat, z in contribs),
        key=lambda t: t[1])
    weak_label = FEATURE_LABELS.get(weak_feat, weak_feat)
    weak_val = _prose_val(weak_feat, row[weak_feat])
    weak_avg = _prose_val(weak_feat, means[weak_feat])
    if weak_dz >= 0 or weak_val == weak_avg:
        case_against = (f"no clear weakness - closest to the pool "
                        f"average in {weak_label} ({weak_val})")
    else:
        case_against = (f"weakest edge is {weak_label} "
                        f"({weak_val} vs pool avg {weak_avg})")
    return {"rank": rank, "player": row["player"], "team": row["team"],
            "player_id": row.get("player_id"),
            "score": round(total, 2), "drivers": drivers,
            "case_for": case_for, "case_against": case_against,
            "minutes": _finite(row.get("mins")),
            "floorprint": _finite(row.get("floorprint")),
            "floorprint_offense": _finite(row.get("floorprint_offense")),
            "floorprint_defense": _finite(row.get("floorprint_defense")),
            "floorprint_box": _finite(row.get("floorprint_box")),
            "floorprint_lineup": _finite(row.get("floorprint_lineup")),
            "lineup_reliability": _finite(row.get("lineup_reliability")),
            "lineup_component_source": row.get("lineup_component_source")}
