from typing import Any

from ...contracts import canonical_team_abbr
from ._helpers import _warehouse_tables


def _cap_players_expected(con: object, team_code: str) -> int | None:
    cols = {r[1] for r in con.execute(
        "PRAGMA table_info(silver_cap_players)").fetchall()}
    if not {"team", "player"} <= cols:
        return None
    rows = con.execute(
        "SELECT player, team"
        + (", _season" if "_season" in cols else "")
        + " FROM silver_cap_players").fetchall()
    if "_season" in cols and rows:
        latest = max(str(r[2] or "") for r in rows)
        rows = [r for r in rows if str(r[2] or "") == latest]
    players = {str(r[0]).lower() for r in rows
               if r[0] and canonical_team_abbr(r[1]) == team_code}
    return len(players)


def roster_population_status(con: object, team_code: str,
                             rows_present: int,
                             tables: set[str] | None = None) -> dict[str, Any]:
    if tables is None:
        tables = _warehouse_tables(con)
    team_code = canonical_team_abbr(team_code)
    expected = None
    reference = None
    if "silver_cap_players" in tables:
        try:
            expected = _cap_players_expected(con, team_code)
            reference = "silver_cap_players"
        except Exception:
            expected = None
            reference = None
    complete = None if expected in (None, 0) else rows_present >= expected
    return {
        "roster_rows_present": rows_present,
        "roster_rows_expected": expected,
        "population_complete": complete,
        "population_reference": reference,
        "supports_team_total": complete is not False,
    }
