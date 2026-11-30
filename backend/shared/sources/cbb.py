
import os
import threading
import time

import polars as pl

from .base import FetchResult, safe

SOURCE = "barttorvik"
URL = "https://barttorvik.com/getadvstats.php"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept": "application/json,text/plain,*/*",
    "Referer": "https://barttorvik.com/",
}

def _f(v):
    try:
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None

_CLIENT = None
_CLIENT_LOCK = threading.Lock()
_CACHE: dict[int, tuple[float, FetchResult]] = {}
_CACHE_LOCK = threading.Lock()
_TTL_S = float(os.environ.get("DIME_CBB_CACHE_TTL_S", "3600"))


def _client():
    global _CLIENT
    if _CLIENT is None:
        with _CLIENT_LOCK:
            if _CLIENT is None:
                import httpx

                _CLIENT = httpx.Client(headers=HEADERS, timeout=30)
    return _CLIENT


def get_player_stats(season_year: int = 2025) -> FetchResult:
    now = time.monotonic()
    with _CACHE_LOCK:
        hit = _CACHE.get(season_year)
        if hit and now - hit[0] < _TTL_S:
            return hit[1]

    def run() -> pl.DataFrame:
        r = _client().get(URL, params={"year": season_year})
        r.raise_for_status()
        out = []
        for x in r.json():
            if not x or len(x) < 64:
                continue
            gp, ppg = _f(x[3]), _f(x[63])
            fga = (_f(x[17]) or 0) + (_f(x[20]) or 0)
            fta = _f(x[14]) or 0
            ts = (_f(x[8]) / 100) if _f(x[8]) is not None else None
            if ts is None and gp and ppg and (fga + 0.44 * fta):
                ts = (ppg * gp) / (2 * (fga + 0.44 * fta))
            out.append({"PLAYER_NAME": x[0], "TEAM": x[1], "GP": gp,
                        "PTS": ppg, "REB": _f(x[59]), "AST": _f(x[60]),
                        "TS_PCT": ts, "USG": _f(x[6])})
        return pl.DataFrame(out) if out else pl.DataFrame()

    res = safe(SOURCE, str(season_year), run)
    if res.ok and res.frame.height > 0:
        with _CACHE_LOCK:
            _CACHE[season_year] = (time.monotonic(), res)
    return res


def _reset_cache_for_tests() -> None:
    global _CLIENT
    with _CACHE_LOCK:
        _CACHE.clear()
    with _CLIENT_LOCK:
        _CLIENT = None
