import re
from pathlib import Path

TOOLS_ROOT = Path(__file__).parents[1] / "shared" / "tools"

RETURN_SLICE_RE = re.compile(r'"rows":\s*\w+\s*\[\s*:(?!\.)(\w+)\]')
CAP_PATTERN_RE = re.compile(r'LIMIT\s+(?:[2-9]|\d{2,})\b|\b(?:rows|items|leaders|board|table|hits|fits|scored|slim)\w*\s*\[\s*:\s*(?:limit|\d+|[A-Z_]+)\s*\]')

JUSTIFIED_ALLOWLIST = {
    "argnorm.py": "slices are string/int normalization, not row truncation",
    "award_results.py": "error-message string truncation only",
    "awards.py": "LIMIT 1 existence probes; scored[:5]/contribs[:3] are the award-race top-N product itself",
    "career_arc.py": "LIMIT 1 identity lookups and year-string slicing only",
    "espn.py": "error-message string truncation only",
    "gamelog.py": "month-name and season-string slices; internal best-game pick",
    "headtohead.py": "LIMIT 40 feeds an internal matchup-string parse for team resolution, not returned rows",
    "history.py": "per-season top-N leaderboard boards by design; limit is a caller-visible parameter",
    "league/briefings.py": "brief sections are top-5 digests by design",
    "league/cap_hold_derivation.py": "year-int parsing and LIMIT 1 cap-line lookups only",
    "league/cap_projection.py": "year-int parsing only",
    "league/cap_projection_output.py": "year-int parsing only",
    "league/cap_projection_rules.py": "year-int parsing only",
    "league/cap_projection_state.py": "year-int parsing only",
    "league/cap_scenario.py": "key=value move parsing slice only",
    "league/cap_sheet.py": "LIMIT 1 identity/cap-line lookups and error-string truncation only",
    "league/cba_cap.py": "LIMIT 1 player/team resolution lookups only",
    "league/cba_two_way.py": "date-string slicing only",
    "league/leaderboards.py": "LIMIT 50 feeds the snapshot ingest of the top-50 board — the board is the product",
    "league/leaders.py": "rows[:5] iterates an already-limited leaderboard for display",
    "league/prospects.py": "LIMIT 8/scored[:5] are positional comp neighborhoods by design, not cohort extraction",
    "league/roster_fit.py": "LIMIT 5/8 feed internal minutes/win-share computations, not returned rows",
    "league/sql_schema.py": "LIMIT clauses live inside documentation example strings, never executed",
    "league/trade_value.py": "fits[:limit] is a ranked shortlist of example legal packages by design, not a cohort census",
    "league/waivers.py": "date-string slicing only",
    "lineup.py": "internal slicing only",
    "lineup_matrix.py": "internal slicing only",
    "phases.py": "internal slicing only",
    "player/_helpers.py": "internal slicing only",
    "player/availability.py": "already honest: meta carries qualifying_pool with the pre-cap total",
    "player/clutch_splits.py": "rows[:12] is a fixed digest view of split categories by design",
    "player/comparisons.py": "comp neighborhoods by design",
    "player/comps.py": "comp neighborhoods by design",
    "player/on_off_wowy.py": "internal slicing only",
    "player/profile.py": "rows[:1] singleton resolution",
    "player/scouting.py": "report sections by design",
    "player/shot_profile.py": "internal slicing only",
    "playtypes.py": "internal slicing only",
    "preview.py": "LIMIT 8 top-scorer preview panels by design; leaders[:2] headline only",
    "priors.py": "internal slicing only",
    "rest.py": "internal slicing only",
    "shared.py": "internal slicing only",
    "shots/leaders.py": "top-N zone leaderboard by design; limit is caller-visible",
    "signing_rules.py": "internal slicing only",
    "sim.py": "internal slicing only",
    "splits.py": "internal slicing only",
    "sql_exec.py": "sql_exec itself is owned by FS3 (#1070) — contract shipped there",
    "team/hub.py": "internal slicing only",
    "team/lineups_rotations.py": "internal slicing only",
    "team/scouting.py": "LIMIT 10/15 report sections by design",
    "team/trajectory_logs.py": "internal slicing only",
    "today.py": "internal slicing only",
    "transactions.py": "internal slicing only",
    "watchlist.py": "internal slicing only",
    "wpa.py": "already honest: meta carries players (pool size) and limit",
    "zone.py": "internal slicing only",
    "zonedelta.py": "internal slicing only",
}


def tool_files():
    return sorted(p for p in TOOLS_ROOT.rglob("*.py") if not p.name.startswith("test"))


def test_no_bare_row_slices_in_tool_returns():
    offenders = []
    for path in tool_files():
        for match in RETURN_SLICE_RE.finditer(path.read_text()):
            line = path.read_text()[:match.start()].count("\n") + 1
            offenders.append(f"{path.relative_to(TOOLS_ROOT)}:{line}")
    assert not offenders, (
        "bare rows[:N] slices in tool returns bypass the truncation contract; "
        "route through apply_row_cap instead: " + ", ".join(offenders))


def test_cap_sites_use_apply_row_cap_or_are_justified():
    unjustified = []
    for path in tool_files():
        src = path.read_text()
        if "apply_row_cap" in src:
            continue
        rel = str(path.relative_to(TOOLS_ROOT))
        if rel in JUSTIFIED_ALLOWLIST:
            continue
        if CAP_PATTERN_RE.search(src):
            unjustified.append(rel)
    assert not unjustified, (
        "files with row-cap patterns must use apply_row_cap or carry an explicit "
        "justification in JUSTIFIED_ALLOWLIST: " + ", ".join(unjustified))
