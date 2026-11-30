
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources import espn, nba_stats

def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--season", default=None)
    ns = args.parse_args()
    if not ns.season:
        from shared.tools._core import current_season
        ns.season = current_season() or "2025-26"
    season: str = ns.season

    total = 0
    res = nba_stats.standings(season)
    if res.ok:
        from scripts.seed_current_season import with_team_tricode
        res.frame = with_team_tricode(res.frame)
        total += store.save_frame("silver_standings", res)
    print("standings:", res.ok, res.frame.height)

    res = nba_stats.leaders("PTS", season)
    if res.ok:
        total += store.save_frame("silver_leaders_pts", res)
    print("leaders:", res.ok, res.frame.height)

    res = espn.injuries(season)
    if res.ok:
        total += store.save_frame("silver_injuries", res)
    print("injuries:", res.ok, res.frame.height)

    print("seeded rows:", total)

if __name__ == "__main__":
    main()
