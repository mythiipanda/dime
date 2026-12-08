
import polars as pl

from .base import FetchResult, safe

SOURCE = "espn"

_espn_ids: dict[str, int] | None = None

NBA_TO_ESPN_ABBREV = {
    "NOP": "NO",
    "GSW": "GS",
    "NYK": "NY",
    "SAS": "SA",
    "UTA": "UTAH",
    "WAS": "WSH",
}


def espn_team_id(abbrev: str) -> int | None:
    global _espn_ids
    abbrev = NBA_TO_ESPN_ABBREV.get(abbrev, abbrev)
    if _espn_ids is None:
        from sportsdataverse.nba import espn_nba_teams

        frame = _pl(espn_nba_teams())
        _espn_ids = {
            str(r["team_abbreviation"]): int(r["team_id"]) for r in frame.to_dicts()
        }
    return _espn_ids.get(abbrev)

def nba_to_espn_team(nba_team_id: int) -> int | None:
    from nba_api.stats.static import teams

    found = teams.find_team_name_by_id(nba_team_id)
    if not found:
        return None
    return espn_team_id(found.get("abbreviation", ""))

def _pl(obj: object) -> pl.DataFrame:
    if isinstance(obj, pl.DataFrame):
        return obj
    try:
        import pandas as pd
    except ImportError:
        return pl.DataFrame()
    if isinstance(obj, pd.DataFrame):
        return pl.from_pandas(obj)
    return pl.DataFrame()

def scoreboard(date_yyyymmdd: str, season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_scoreboard

    def run() -> pl.DataFrame:
        return _pl(espn_nba_scoreboard(dates=date_yyyymmdd))

    return safe(SOURCE, season, run)

def standings(season_year: int, season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_standings

    def run() -> pl.DataFrame:
        return _pl(espn_nba_standings(season=season_year))

    return safe(SOURCE, season, run)

def team_roster(team_id: int, season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_team_roster

    def run() -> pl.DataFrame:
        eid = nba_to_espn_team(team_id)
        if eid is None:
            return pl.DataFrame()
        return _pl(espn_nba_team_roster(team_id=eid))

    return safe(SOURCE, season, run)

def team_schedule(team_id: int, season_year: int, season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_team_schedule

    def run() -> pl.DataFrame:
        eid = nba_to_espn_team(team_id)
        if eid is None:
            return pl.DataFrame()
        return _pl(espn_nba_team_schedule(team_id=eid, season=season_year))

    return safe(SOURCE, season, run)

def player_gamelog(athlete_id: int, season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_player_gamelog

    def run() -> pl.DataFrame:
        return _pl(espn_nba_player_gamelog(athlete_id=athlete_id))

    return safe(SOURCE, season, run)

def serialize_object_columns(frame: pl.DataFrame) -> pl.DataFrame:
    import json as _json

    for name, dtype in zip(frame.columns, frame.dtypes):
        if dtype == pl.Object:
            frame = frame.with_columns(
                pl.col(name).map_elements(
                    lambda v: _json.dumps(v) if isinstance(v, (list, dict)) else v,
                    return_dtype=pl.Utf8,
                ).alias(name)
            )
    return frame


def injuries(season: str) -> FetchResult:
    from sportsdataverse.nba import espn_nba_injuries

    def run() -> pl.DataFrame:
        return serialize_object_columns(_pl(espn_nba_injuries()))

    return safe(SOURCE, season, run)
