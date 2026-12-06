
import polars as pl

from .base import FetchResult, safe

SOURCE = "pbpstats"
BASE = "https://api.pbpstats.com"

def _timeout():
    import httpx

    return httpx.Timeout(connect=10.0, read=15.0, write=10.0, pool=10.0)


def _rows(payload) -> pl.DataFrame:
    rows = payload.get("results", payload)
    if isinstance(rows, dict):
        rows = [rows]
    return pl.DataFrame(rows) if rows else pl.DataFrame()


def _get(path: str, params: dict) -> pl.DataFrame:
    import httpx

    r = httpx.get(BASE + path, params=params, timeout=_timeout())
    r.raise_for_status()
    return _rows(r.json())


async def _aget(client, path: str, params: dict) -> pl.DataFrame:
    r = await client.get(BASE + path, params=params)
    r.raise_for_status()
    return _rows(r.json())


def make_client():
    import httpx

    return httpx.AsyncClient(timeout=_timeout())


async def awowy(client, player_ids: list[int], team_id: int, season: str,
                only_with: bool = True) -> pl.DataFrame:
    return await _aget(
        client,
        "/get-wowy-stats/nba",
        {"PlayerIds": ",".join(str(i) for i in player_ids),
         "TeamId": team_id, "Season": season,
         "SeasonType": "Regular Season",
         "OnlyWithPlayers": str(only_with).lower()},
    )


async def afour_factors(client, player_id: int, team_id: int, season: str) -> pl.DataFrame:
    return await _aget(
        client,
        "/get-four-factor-on-off/nba",
        {"PlayerId": player_id, "TeamId": team_id,
         "Season": season, "SeasonType": "Regular Season"},
    )

def on_off(
    player_id: int, team_id: int, season: str, stat_type: str = "team",
) -> FetchResult:
    def run() -> pl.DataFrame:
        return _get(
            f"/get-on-off/nba/{stat_type}",
            {"PlayerId": player_id, "TeamId": team_id,
             "Season": season, "SeasonType": "Regular Season"},
        )

    return safe(SOURCE, season, run)

def wowy(
    player_ids: list[int], team_id: int, season: str, only_with: bool = True,
) -> FetchResult:
    def run() -> pl.DataFrame:
        return _get(
            "/get-wowy-stats/nba",
            {"PlayerIds": ",".join(str(i) for i in player_ids),
             "TeamId": team_id, "Season": season,
             "SeasonType": "Regular Season",
             "OnlyWithPlayers": str(only_with).lower()},
        )

    return safe(SOURCE, season, run)

def four_factors(player_id: int, team_id: int, season: str) -> FetchResult:
    def run() -> pl.DataFrame:
        return _get(
            "/get-four-factor-on-off/nba",
            {"PlayerId": player_id, "TeamId": team_id,
             "Season": season, "SeasonType": "Regular Season"},
        )

    return safe(SOURCE, season, run)
