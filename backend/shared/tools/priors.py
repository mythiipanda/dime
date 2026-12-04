
import math
from typing import Any

from langchain_core.tools import tool

from ._core import calendar_last_completed_season, last_completed_season
from .league._helpers import _warehouse_tables

PRIOR_FLOOR = 2022


def completed_cap() -> str | None:
    return last_completed_season() or calendar_last_completed_season()


def prior_end_years() -> list[int]:
    latest = completed_cap()
    if not latest:
        return []
    return list(range(PRIOR_FLOOR, int(latest[:4]) + 2))


def prior_season_label(end_year: int) -> str:
    return f"{int(end_year) - 1}-{str(int(end_year))[2:]}"
ESTIMATE_LABEL = ("documented-estimate: possession-weighted mean of "
                  "current-season RAPM plus prior-season RAPM")

def season_label(end_year: object) -> str:
    return prior_season_label(int(str(end_year).strip()))

def clamp_prior_seasons(seasons: object) -> list[int]:
    if seasons is None:
        return prior_end_years()
    if isinstance(seasons, (int, str)):
        seasons = [seasons]
    out: list[int] = []
    for s in list(seasons):
        try:
            year = int(str(s).strip()[:4])
        except (TypeError, ValueError):
            continue
        done = completed_cap()
        cap = int(done[:4]) + 1 if done else PRIOR_FLOOR
        out.append(max(PRIOR_FLOOR, min(cap, year)))
    return sorted(set(out))

def blend_estimate(current: dict[str, Any] | None,
                   priors: list[dict[str, Any]]) -> dict[str, Any] | None:
    parts = ([current] if current else []) + list(priors or [])
    weighted = [(float(p["rapm"]), int(p["possessions"])) for p in parts
                if p.get("rapm") is not None and (p.get("possessions") or 0) > 0
                and math.isfinite(float(p["rapm"]))]
    if not weighted:
        return None
    total = sum(w for _, w in weighted)
    estimate = sum(r * (w / total) for r, w in weighted)
    return {"estimate": round(estimate, 2),
            "total_possessions": total}

@tool(description='Prior-informed RAPM for one player.\n\nBlends current-season silver_rapm with silver_rapm_prior seasons.\nReturns a documented estimate, or an honest empty when missing.')
def get_rapm_prior(player: str = "", seasons: object = None) -> dict[str, Any]:
    from .. import store as _store

    name = str(player or "").strip()
    if not name:
        return {"tool": "get_rapm_prior", "ok": False, "rows": {},
                "meta": {}, "error": "player needed"}
    want = clamp_prior_seasons(seasons)
    if not want:
        return {"tool": "get_rapm_prior", "ok": False, "rows": {},
                "meta": {}, "error": "no usable prior seasons"}
    labels = [prior_season_label(y) for y in want]
    con = _store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        if "silver_rapm_prior" not in tables:
            return {"tool": "get_rapm_prior", "ok": False, "rows": {},
                    "meta": {"estimate": ESTIMATE_LABEL},
                    "error": "rapm priors not seeded yet"}
        like = f"%{name.lower()}%"
        cur = None
        pid: str | None = None
        if "silver_rapm" in tables:
            row = con.execute(
                """SELECT player_id, name, rapm, possessions FROM silver_rapm
                WHERE _season = ? AND LOWER(name) LIKE ?
                ORDER BY possessions DESC LIMIT 1""",
                [last_completed_season(), like],
            ).fetchone()
            if row:
                cur = {"player_id": str(row[0]), "name": row[1],
                       "rapm": row[2], "possessions": row[3] or 0,
                       "season": last_completed_season()}
                pid = str(row[0])
        placeholders = ", ".join("?" * len(labels))
        if pid is None:
            top = con.execute(
                f"""SELECT player_id FROM silver_rapm_prior
                WHERE LOWER(name) LIKE ? AND _season IN ({placeholders})
                ORDER BY possessions DESC LIMIT 1""",
                [like, *labels],
            ).fetchone()
            if top:
                pid = str(top[0])
        if pid is None:
            prior_rows = []
        else:
            prior_rows = con.execute(
                f"""SELECT player_id, name, rapm, possessions, _season
                FROM silver_rapm_prior
                WHERE LOWER(name) LIKE ? AND _season IN ({placeholders})
                AND CAST(player_id AS VARCHAR) = CAST(? AS VARCHAR)
                ORDER BY _season""",
                [like, *labels, pid],
            ).fetchall()
    finally:
        con.close()
    priors = [{"player_id": str(r[0]), "name": r[1], "rapm": r[2],
               "possessions": r[3] or 0, "season": r[4]} for r in prior_rows]
    if cur is None and not priors:
        return {"tool": "get_rapm_prior", "ok": False, "rows": {},
                "meta": {"estimate": ESTIMATE_LABEL, "seasons": labels},
                "error": f"no RAPM rows for '{name}'"}
    blended = blend_estimate(cur, priors)
    head = cur or (priors[-1] if priors else {})
    return {"tool": "get_rapm_prior", "ok": True,
            "rows": {"player": head.get("name"), "player_id": head.get("player_id"),
                     "estimate": (blended or {}).get("estimate"),
                     "current": cur, "priors": priors,
                     "seasons_used": sorted({p["season"] for p in priors})},
            "meta": {"estimate": ESTIMATE_LABEL, "source": "rapm-lite plus rapm-prior",
                     "seasons": labels}}
