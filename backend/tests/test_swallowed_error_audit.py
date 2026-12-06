import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BASELINE_SILENT_EXCEPT_PASSES = json.loads(r'''{
  "backend/analyst/direct_data.py": 5,
  "backend/scripts/build_silver_player_season.py": 2,
  "backend/scripts/refresh_warehouse.py": 1,
  "backend/scripts/seed_bbref_league_pages.py": 1,
  "backend/scripts/seed_early_team_seasons.py": 1,
  "backend/scripts/seed_four_factors.py": 1,
  "backend/scripts/seed_playtypes.py": 3,
  "backend/scripts/seed_team_ratings.py": 3,
  "backend/scripts/seed_tracking.py": 3,
  "backend/scripts/seed_wowy.py": 1,
  "backend/shared/coverage.py": 3,
  "backend/shared/persist_cache.py": 1,
  "backend/shared/query.py": 2,
  "backend/shared/sources/espn.py": 1,
  "backend/shared/sources/hist_salaries.py": 1,
  "backend/shared/store/connections.py": 8,
  "backend/shared/store/queries.py": 1,
  "backend/shared/store/schema.py": 3,
  "backend/shared/tools/_core.py": 5,
  "backend/shared/tools/career_arc.py": 4,
  "backend/shared/tools/league/_helpers.py": 2,
  "backend/shared/tools/league/cap_hold_derivation.py": 5,
  "backend/shared/tools/league/cap_sheet.py": 2,
  "backend/shared/tools/league/cba_cap.py": 2,
  "backend/shared/tools/league/clutch.py": 3,
  "backend/shared/tools/league/draft_contracts.py": 1,
  "backend/shared/tools/league/playoffs_sim.py": 2,
  "backend/shared/tools/league/ratings.py": 2,
  "backend/shared/tools/league/sql_schema.py": 8,
  "backend/shared/tools/league/standings.py": 1,
  "backend/shared/tools/league/trade_value.py": 1,
  "backend/shared/tools/lineup_matrix.py": 1,
  "backend/shared/tools/player/_helpers.py": 2,
  "backend/shared/tools/player/availability.py": 1,
  "backend/shared/tools/player/clutch_splits.py": 5,
  "backend/shared/tools/player/comparisons.py": 8,
  "backend/shared/tools/player/on_off_leaders.py": 1,
  "backend/shared/tools/player/on_off_wowy.py": 3,
  "backend/shared/tools/player/profile.py": 2,
  "backend/shared/tools/player/scouting.py": 3,
  "backend/shared/tools/preview.py": 5,
  "backend/shared/tools/shared.py": 10,
  "backend/shared/tools/shots/chart.py": 2,
  "backend/shared/tools/shots/zones.py": 1,
  "backend/shared/tools/splits.py": 1,
  "backend/shared/tools/team/lineups_rotations.py": 2,
  "backend/shared/tools/team/scouting.py": 3,
  "backend/shared/tools/watchlist.py": 2
}''')


def _production_python_files():
    return sorted(
        path for path in ROOT.rglob("*.py")
        if "tests" not in path.parts and "__pycache__" not in path.parts
    )


def test_no_new_silent_exception_swallows_classwide():
    offenders = {}
    for path in _production_python_files():
        source = path.read_text(errors="ignore")
        count = len(re.findall(r"except Exception:\s*\n\s+pass\b", source))
        if count:
            offenders[path.relative_to(ROOT.parent).as_posix()] = count
    failures = []
    for path, count in sorted(offenders.items()):
        baseline = BASELINE_SILENT_EXCEPT_PASSES.get(path, 0)
        if count > baseline:
            failures.append(f"{path}: {count} silent except-pass blocks, baseline allows {baseline}")
    assert not failures, "silent exception swallows may only shrink; " + "; ".join(failures)


def test_fixed_seeders_still_have_no_silent_exception_swallows():
    for name in ("seed_on_off_derived.py", "seed_free_agents.py"):
        src = (ROOT / "scripts" / name).read_text()
        assert not re.findall(r"except Exception:\s*\n\s+pass\b", src), f"{name} still has silent except-pass"
