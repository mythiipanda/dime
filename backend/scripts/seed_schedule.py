import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared import store
from shared.sources import espn
from shared.tools._core import calendar_last_completed_season, current_season

TABLE = "silver_schedule"
SOURCE = "espn:team_schedule"
FAIL_ROWS = -1


def end_year(season: str) -> int:
    return int(season[:4]) + 1


def nba_teams() -> list[dict]:
    from nba_api.stats.static import teams
    return teams.get_teams()


def seeded_seasons() -> set[str]:
    try:
        con = store.connect(read_only=True)
    except Exception:
        return set()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in tables:
            return set()
        rows = con.execute(
            f'SELECT DISTINCT _season FROM "{TABLE}"').fetchall()
        return {str(r[0]) for r in rows if r and r[0]}
    except Exception:
        return set()
    finally:
        con.close()


def seeded_teams(season: str) -> set[str]:
    try:
        con = store.connect(read_only=True)
    except Exception:
        return set()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in tables:
            return set()
        rows = con.execute(
            f'SELECT DISTINCT team_abbreviation FROM "{TABLE}" '
            "WHERE _season = ?", [season]).fetchall()
        return {str(r[0]) for r in rows if r and r[0]}
    except Exception:
        return set()
    finally:
        con.close()


def seed_team_season(team: dict, season: str, live: bool,
                     fetch_fn=None) -> bool:
    abbr = team["abbreviation"]
    entity = f"team:{abbr}"
    fetch = fetch_fn or espn.team_schedule
    try:
        res = fetch(team["id"], end_year(season), season)
        if res.ok and res.frame.height > 0:
            import polars as pl
            frame = res.frame
            frame = espn.serialize_object_columns(frame)
            frame = frame.with_columns(
                pl.lit(abbr).alias("team_abbreviation"))
            store.write_unit(
                TABLE, frame, season, SOURCE, entity,
                "_season = ? AND _entity = ?", [season, entity])
            print(f"saved {TABLE} {season} {entity} rows={frame.height}",
                  flush=True)
            return True
    except Exception as exc:
        print(f"failed {TABLE} {season} {entity}: {exc}", flush=True)
        return False
    print(f"failed {TABLE} {season} {entity}: empty upstream response",
          flush=True)
    return False


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", default=None,
                    help="comma-separated season labels; default live season "
                         "plus missing completed seasons back to 2024-25")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    live = current_season()
    if args.seasons:
        seasons = [s.strip() for s in args.seasons.split(",") if s.strip()]
    else:
        seasons = [live] if live else []
        completed = calendar_last_completed_season()
        if completed:
            start = int(completed[:4])
            for y in range(start, max(2024, start - 2) - 1, -1):
                label = f"{y}-{str(y + 1)[2:]}"
                if label != live:
                    seasons.append(label)
    teams = nba_teams()
    failures = 0
    for season in seasons:
        is_live = season == live
        present = set() if is_live or args.force else seeded_teams(season)
        for team in teams:
            if team["abbreviation"] in present:
                continue
            if not seed_team_season(team, season, is_live):
                failures += 1
    if failures:
        print(f"{failures} team-season fetches failed", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
