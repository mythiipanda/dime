import re as _re_mod
import threading as _threading
import time as _time
from typing import Any

from .._core import warehouse_identity_meta
from ..season_semantics import annotate_schema
from ._helpers import _pkg, _warehouse_tables

_SQL_TABLES = [
    "silver_standings", "silver_playoffs", "silver_team_ratings",
    "silver_clutch", "silver_player_gamelogs", "silver_team_games",
    "silver_leaders_pts", "silver_leaders_reb", "silver_leaders_ast",
    "silver_leaders_stl", "silver_leaders_blk", "silver_boxscores",
    "silver_leaders_dreb", "silver_leaders_fg_pct",
    "silver_leaders_fta", "silver_leaders_ft_pct",
    "silver_lineups", "silver_shots", "silver_hustle_player",
    "silver_hustle_team", "silver_injuries", "silver_injury_entries",
    "silver_hist_gamelogs",
    "silver_hist_standings", "silver_hist_possessions",
    "silver_hist_shots", "silver_hist_lineups", "silver_salaries",
    "silver_hist_draft", "silver_hist_team_seasons", "silver_raptor_player",
    "silver_free_agents", "silver_cap_room",
    "silver_draft_boards", "silver_prospect_stats",
    "silver_raptor_team",
    "silver_hist_player_seasons", "silver_player_season", "silver_advanced",
    "silver_on_off", "silver_four_factors", "silver_four_factors_team",
    "silver_cap_players", "silver_news",
    "silver_rapm", "silver_rapm_prior", "silver_impact",
    "silver_hist_hustle", "silver_hist_pbp", "silver_playtypes",
    "silver_bbref_awards", "silver_combine", "silver_rosters",
    "silver_schedule", "silver_stints", "silver_playoff_gamelogs",
    "silver_transactions", "silver_contracts", "silver_preseason_projections",
    "silver_future_picks", "silver_draft_value_curve",
    "silver_bbref_gamelogs_2024_25", "silver_boxscores_ext",
    "silver_cap_history",
    "silver_hist_salaries",
    "silver_playoff_inactive", "silver_scoreboard",
    "silver_tracking_pt_defend", "silver_tracking_pt_shot",
    "silver_tracking_pt_stats", "silver_wowy", "silver_zone_splits",
    "silver_on_off_derived", "silver_wowy_derived", "silver_games_missed",
    "silver_player_impact",
    "silver_player_dimension", "silver_contract_overrides",
    "silver_coaches_history", "silver_officials",
    "silver_rookie_extensions",
]

RERUN_ROW_CAP = 200
RERUN_TIMEOUT_S = 30
RERUN_RESULT_BYTES = int(__import__('os').environ.get('DIME_SQL_RESULT_BYTES', '12288'))

_SCHEMA_TTL_S = 3600.0
_SCHEMA_DISPLAY_COLUMN_LIMIT = 40
_TYPE_COMPACT_LEN = 60
_schema_cache: dict[str, object] = {"at": 0.0, "present": [], "cols": {}}
_schema_cache_stats: dict[str, int] = {"hits": 0, "misses": 0}
_season_span_cache: dict[str, object] = {"at": 0.0, "spans": {}}


def _compact_type(type_str: str) -> str:
    if len(type_str) <= _TYPE_COMPACT_LEN:
        return type_str
    collapsed = type_str
    for _ in range(4):
        shrunk = _re_mod.sub(r"\([^()]*\)", "(…)", collapsed)
        if shrunk == collapsed or len(shrunk) <= _TYPE_COMPACT_LEN:
            collapsed = shrunk
            break
        collapsed = shrunk
    return collapsed


def _describe_warehouse_schema(cols: dict[str, dict]) -> str:
    display, budget = _schema_for_display(cols)
    lines = []
    truncated = budget["truncated_tables"]
    for table, columns in display.items():
        line = f"{table}: {', '.join(columns)}"
        if table == 'silver_hist_draft':
            line += (". Raw draft rows only: value-curve, median-career-WAR-by-slot,"
                     " and pick-value-index asks belong to silver_draft_value_curve"
                     " (SLOT, MEDIAN_CAREER_WAR, VALUE_INDEX; one row per slot 1-60)"
                     " via sql_exec, not to aggregating this table.")
        if table == 'silver_hist_lineups':
            line += (". Variant rows: MUST filter season_type ('regular-season', 'playoffs'),"
                     " measure_type ('base', 'advanced', 'defense', 'misc', 'opponent', 'scoring', 'usage'),"
                     " per_mode ('totals', 'pergame'). Default: regular-season/base/totals."
                     " Never aggregate across variants: each unit appears up to 28 times (2x7x2), so unfiltered sums multiply minutes and possessions. Ratings and pace are populated only in advanced;"
                     " join on group_id, team_id, _season, season_type, per_mode with measure_type='advanced'.")
        omitted = truncated.get(table)
        if omitted:
            line += (
                f" (schema truncated: showing {omitted['shown_columns']} of "
                f"{omitted['total_columns']} columns; "
                f"{omitted['omitted_columns']} omitted)"
            )
        lines.append(line)
    return "\n".join(lines)


def _schema_for_display(
        cols: dict[str, dict]
        ) -> tuple[dict[str, dict], dict[str, Any]]:
    schema_cols = {
        table: (columns if isinstance(columns, dict)
                else {name: {} for name in columns})
        for table, columns in cols.items()
    }
    annotated = annotate_schema({"tables": schema_cols})["tables"]
    display: dict[str, dict] = {}
    truncated_tables: dict[str, dict[str, int]] = {}
    provenance = {name.lower() for name in _pkg().store.PROVENANCE_COLS}
    limit = _SCHEMA_DISPLAY_COLUMN_LIMIT
    for table, columns in annotated.items():
        names = list(columns)
        preferred = []
        for name, metadata in columns.items():
            semantics = metadata.get("season_semantics", {})
            if (name.lower() in provenance
                    or (table == 'silver_hist_lineups' and name in {'season_type', 'measure_type', 'per_mode'})
                    or (semantics.get("encoding") not in (None, "unknown")
                        and semantics.get("source")
                        != "no source-backed mapping")):
                preferred.append(name)
        selected = set(preferred[:limit])
        for name in names:
            if len(selected) >= limit:
                break
            selected.add(name)
        display[table] = {
            name: metadata for name, metadata in columns.items()
            if name in selected
        }
        if len(names) > len(display[table]):
            shown = len(display[table])
            truncated_tables[table] = {
                "total_columns": len(names),
                "shown_columns": shown,
                "omitted_columns": len(names) - shown,
            }
    return display, {
        "max_columns_per_table": limit,
        "truncated_tables": truncated_tables,
    }


def _clear_warehouse_schema_cache() -> None:
    _schema_cache["at"] = 0.0
    _schema_cache["present"] = []
    _schema_cache["cols"] = {}
    _schema_cache_stats["hits"] = 0
    _schema_cache_stats["misses"] = 0
    _season_span_cache["at"] = 0.0
    _season_span_cache["spans"] = {}


def _warehouse_schema_cache_info() -> dict[str, float]:
    return {"hits": _schema_cache_stats["hits"],
            "misses": _schema_cache_stats["misses"],
            "at": _schema_cache["at"]}


def _season_span(seasons: list[str]) -> str:
    labels = sorted({
        str(value).strip() for value in seasons
        if value is not None and str(value).strip()
    })
    if not labels:
        return "n/a"
    count = len(labels)
    unit = "season" if count == 1 else "seasons"
    return f"{labels[0]}..{labels[-1]} ({count} {unit})"


def _table_seasons(table: str, columns: dict[str, Any]) -> list[str]:
    names = {str(name).lower() for name in columns}
    upper = {str(name).upper() for name in columns}
    if "_season" not in names:
        return []
    if "game_id" in upper:
        try:
            return list(_pkg().store.seasons_with_data(table))
        except Exception:
            return []
    con = _pkg().store.connect(read_only=True)
    try:
        rows = con.execute(
            f"SELECT DISTINCT _season FROM {table} ORDER BY _season"
        ).fetchall()
    except Exception:
        return []
    finally:
        con.close()
    return [str(row[0]) for row in rows if row and row[0] is not None]


def _get_warehouse_season_spans(
        present: list[str], columns: dict[str, dict[str, Any]]
        ) -> dict[str, str]:
    now = _time.monotonic()
    at = float(_season_span_cache.get("at") or 0.0)
    if now - at < _SCHEMA_TTL_S and _season_span_cache.get("spans"):
        return dict(_season_span_cache["spans"])
    spans = {
        name: _season_span(_table_seasons(name, columns.get(name) or {}))
        for name in present
    }
    _season_span_cache["at"] = now
    _season_span_cache["spans"] = spans
    return dict(spans)


_COLUMN_UNITS: dict[str, tuple[str, str]] = {
    "PCT": ("fraction_0_1", "fraction on a 0-1 scale, not a 0-100 number"),
    "MPG": ("minutes_per_game", "minutes per game, not total minutes; "
                                "multiply by GP for a season total"),
    "PPG": ("points_per_game", "points per game, not a season total"),
    "RPG": ("rebounds_per_game", "rebounds per game, not a season total"),
    "APG": ("assists_per_game", "assists per game, not a season total"),
    "SPG": ("steals_per_game", "steals per game, not a season total"),
    "BPG": ("blocks_per_game", "blocks per game, not a season total"),
    "GP": ("games_played", "games played; the denominator for a per-game rate"),
    "GS": ("games_started", "games started, at most GP"),
    "MP": ("total_minutes", "total minutes played across the season"),
    "AGE": ("years", "age in years"),
    "RANK": ("rank", "leading rank; a tie shares it"),
    "RATE": ("per_100_possessions", "rate per 100 possessions"),
    "RAPM": ("points_per_100_possessions", "regularized adjusted plus-minus per 100 possessions"),
    "POSSESSIONS": ("possessions", "total tracked possessions"),
    "AWARD_SHARE": ("fraction_0_1", "fraction of maximum possible award points won"),
    "VOTES_FIRST": ("first_place_votes", "number of first-place award votes received"),
    "STANDING_REACH": ("inches", "standing reach measured in inches at the NBA draft combine"),
    "WINGSPAN": ("inches", "wingspan measured in inches at the NBA draft combine"),
    "HEIGHT_WO_SHOES": ("inches", "height without shoes measured in inches at the NBA draft combine"),
    "SALARY": ("usd_dollars", "cap hit in US dollars for the row's season"),
    "COMMITTED_SALARY": ("usd_dollars", "committed salary in US dollars for the cap season"),
    "PENDING_OPTION_SALARY": ("usd_dollars", "salary in US dollars pending player/team option decisions"),
    "FA_HOLDS_EST": ("usd_dollars", "estimated free-agent cap holds in US dollars"),
    "INCOMPLETE_ROSTER_CHARGES": ("usd_dollars", "roster charges in US dollars for incomplete rosters"),
    "ROSTER_CHARGE_MINIMUM": ("usd_dollars", "minimum salary used for incomplete-roster charges in US dollars"),
    "PROJECTED_ROOM": ("usd_dollars", "projected cap room in US dollars"),
    "MAX_ROOM": ("usd_dollars", "maximum achievable cap room in US dollars"),
    "PROJECTED_CAP": ("usd_dollars", "projected salary cap in US dollars"),
    "PROJECTED_TAX": ("usd_dollars", "projected luxury tax line in US dollars"),
    "PROJECTED_APRON1": ("usd_dollars", "projected first apron in US dollars"),
    "PROJECTED_APRON2": ("usd_dollars", "projected second apron in US dollars"),
    "ROOM_EST": ("usd_dollars", "estimated cap room in US dollars"),
    "NTMLE_EST": ("usd_dollars", "estimated non-taxpayer mid-level exception in US dollars"),
    "BAE_EST": ("usd_dollars", "estimated bi-annual exception in US dollars"),
    "TMLE_EST": ("usd_dollars", "estimated taxpayer mid-level exception in US dollars"),
    "PRIOR_SALARY": ("usd_dollars", "prior-season salary in US dollars"),
    "CAP_HOLD_EST": ("usd_dollars", "estimated cap hold in US dollars"),
    "CAP_HOLD": ("usd_dollars", "cap hold in US dollars"),
    "SALARY_CAP": ("usd_dollars", "salary cap in US dollars for the season"),
    "LUXURY_TAX": ("usd_dollars", "luxury tax line in US dollars for the season"),
    "APRON_1": ("usd_dollars", "first apron in US dollars for the season"),
    "APRON_2": ("usd_dollars", "second apron in US dollars for the season"),
    "CAP_HIT": ("usd_dollars", "cap hit in US dollars"),
    "DEAD_MONEY": ("usd_dollars", "dead money in US dollars counting against the cap"),
}
_COLUMN_PREFIX_UNITS: tuple[tuple[str, tuple[str, str]], ...] = (
    ("_PCT", ("fraction_0_1",
              "fraction on a 0-1 scale, not a 0-100 number")),
    ("_PTS_PER_100", ("points_per_100_possessions",
                      "points per 100 possessions")),
)
_COLUMN_SUFFIXES = ("_PTS", "_REB", "_AST", "_STL", "_BLK", "_TOV", "_MIN")
_PROVENANCE_PREFIXES = ("_PROV_",)


def _column_semantics(table: str, name: str) -> tuple[str, str]:
    table_key = str(table or "").lower()
    upper = str(name or "").upper()
    if table_key == "silver_salaries":
        if upper == "SALARY":
            return (
                "usd_dollars",
                "cap hit for the row's _season; payroll sums this after "
                "filtering rows to the requested _season",
            )
        if upper == "GUARANTEED":
            return (
                "usd_dollars",
                "remaining guaranteed salary in US dollars",
            )
        if _re_mod.fullmatch(r"SALARY_\d{4}_\d{2}", upper):
            label = f"{upper[7:11]}-{upper[12:14]}"
            return (
                "usd_dollars",
                f"contract-year salary for exactly {label}; use only for "
                "that requested year, never as a substitute for another year",
            )
    if table_key == "silver_leaders_pts":
        cumulative_units = {
            "PTS": ("total_points", "points"),
            "REB": ("total_rebounds", "rebounds"),
            "AST": ("total_assists", "assists"),
        }
        if upper in cumulative_units:
            unit, stat = cumulative_units[upper]
            note = (
                f"cumulative season {stat}; seed_current_season.load_leaders loads this table "
                "from nba_stats.leaders, whose LeagueLeaders endpoint defaults "
                "per_mode48 to PerMode48.default='Totals'"
            )
            return unit, note
    if table_key == "silver_prospect_stats" and upper == "USG":
        return (
            "pct",
            "usage rate in percentage points on a 0-100 scale, not a 0-1 fraction",
        )
    if table_key == "silver_player_impact":
        impact_units = {
            "FLOORPRINT": (
                "points_per_100_vs_average",
                "floorprint impact: points added per 100 possessions versus an "
                "average player, blending lineup outcomes with box-score evidence; "
                "a player-season without a row is unavailable, never zero",
            ),
            "FLOORPRINT_OFFENSE": (
                "points_per_100_vs_average",
                "offensive floorprint component in points per 100 possessions "
                "versus an average player",
            ),
            "FLOORPRINT_DEFENSE": (
                "points_per_100_vs_average",
                "defensive floorprint component in points per 100 possessions "
                "versus an average player; positive defense is good",
            ),
            "FLOORPRINT_BOX": (
                "points_per_100_vs_average",
                "box-score evidence component of floorprint in points per 100 "
                "possessions versus an average player",
            ),
            "FLOORPRINT_BOX_OFFENSE": (
                "points_per_100_vs_average",
                "offensive box-score evidence component of floorprint in points "
                "per 100 possessions versus an average player",
            ),
            "FLOORPRINT_BOX_DEFENSE": (
                "points_per_100_vs_average",
                "defensive box-score evidence component of floorprint in points "
                "per 100 possessions versus an average player; positive defense is good",
            ),
            "PRIOR_FLOORPRINT": (
                "points_per_100_vs_average",
                "prior-season floorprint the current estimate regresses toward at "
                "low reliability, in points per 100 possessions versus an average player",
            ),
            "BOX_RELIABILITY": (
                "fraction_0_1",
                "0-1 shrinkage reliability of the box-score component; low values "
                "regress toward the prior",
            ),
            "MINUTES_RELIABILITY": (
                "fraction_0_1",
                "0-1 sample-size reliability from minutes; low values mean small-sample context",
            ),
            "FLOORPRINT_LINEUP": (
                "points_per_100_vs_average",
                "lineup-outcome component of floorprint in points per 100 "
                "possessions versus an average player",
            ),
            "LINEUP_RELIABILITY": (
                "fraction_0_1",
                "0-1 shrinkage reliability of the lineup component; low reliability "
                "or few minutes regresses toward the prior, so caveat small samples "
                "instead of treating the estimate as settled",
            ),
            "MINUTES": (
                "total_minutes",
                "total minutes played across the season; the floorprint sample-size context",
            ),
        }
        if upper in impact_units:
            return impact_units[upper]
    if table_key == "silver_hist_player_seasons":
        totals_units = {
            "PTS_TOTAL": (
                "total_points",
                "cumulative season points from upstream sportsdataverse totals slice",
            ),
            "REB_TOTAL": (
                "total_rebounds",
                "cumulative season rebounds from upstream sportsdataverse totals slice",
            ),
            "AST_TOTAL": (
                "total_assists",
                "cumulative season assists from upstream sportsdataverse totals slice",
            ),
            "GP_TOTAL": (
                "games",
                "games played associated with upstream sportsdataverse totals slice",
            ),
        }
        if upper in totals_units:
            return totals_units[upper]
        per_game_units = {
            "PTS": (
                "points_per_game",
                "per-game average; seed_player_season_stats.py stores "
                "regular-season rows filtered to per_mode='pergame', not "
                "cumulative totals",
            ),
            "REB": (
                "rebounds_per_game",
                "per-game average; seed_player_season_stats.py stores "
                "regular-season rows filtered to per_mode='pergame', not "
                "cumulative totals",
            ),
            "AST": (
                "assists_per_game",
                "per-game average; seed_player_season_stats.py stores "
                "regular-season rows filtered to per_mode='pergame', not "
                "cumulative totals",
            ),
        }
        if upper in per_game_units:
            return per_game_units[upper]
    per_game_min_tables = {
        "silver_advanced", "silver_hist_player_seasons", "silver_hist_hustle",
        "silver_bbref_gamelogs",
    }
    total_min_tables = {
        "silver_leaders_pts", "silver_leaders_reb", "silver_leaders_ast",
        "silver_leaders_stl", "silver_leaders_blk", "silver_clutch",
        "silver_hist_gamelogs", "silver_hist_lineups",
        "silver_hist_team_seasons", "silver_hustle_player", "silver_hustle_team",
    }
    if upper == "MIN":
        if table_key in per_game_min_tables or table_key.startswith("silver_bbref_gamelogs"):
            return (
                "minutes_per_game",
                "minutes per game, not total minutes — multiply by GP for a "
                "season total; the leaders/clutch/lineups tables carry totals "
                "in MIN instead, so never compare or join MIN across tables",
            )
        if table_key in total_min_tables:
            return (
                "total_minutes",
                "total minutes across the season, not per game — divide by GP "
                "for a per-game rate; silver_advanced and silver_hist_player_seasons "
                "carry per-game minutes in MIN instead, so never compare or join "
                "MIN across tables",
            )
    cent_pct_tables = {"silver_hist_lineups", "silver_hist_player_seasons"}
    if upper == "TS_PCT":
        if table_key in cent_pct_tables:
            return (
                "pct_0_100",
                "true shooting on a 0-100 percentage-point scale, not a 0-1 "
                "fraction — silver_hist_team_seasons carries ts_pct as a 0-1 "
                "fraction instead, so never compare ts_pct across tables "
                "without rescaling",
            )
        if table_key == "silver_hist_team_seasons":
            return (
                "fraction_0_1",
                "true shooting as a 0-1 fraction, not 0-100 — silver_hist_lineups "
                "and silver_hist_player_seasons carry ts_pct on a 0-100 scale "
                "instead, so never compare ts_pct across tables without rescaling",
            )
    if table_key in cent_pct_tables and upper.endswith("_PCT") and not upper.endswith("_RANK"):
        return (
            "pct_0_100",
            "percentage points on a 0-100 scale, not a 0-1 fraction — the "
            "matching columns in other warehouse tables are often 0-1 fractions, "
            "so check the scale before comparing across tables",
        )
    if upper == "SEASON" and table_key in {
        "silver_cap_history", "silver_hist_player_seasons",
    }:
        return (
            "season_end_year",
            "season as the end-year integer (2026 means the 2025-26 season) — "
            "report the season_label column when one exists and never relabel "
            "from the integer; tables keyed by _season use the '2025-26' label "
            "string instead",
        )
    if upper == "SEASON_LABEL":
        return (
            "season_label",
            "human-readable season label like '2025-26' — report this verbatim "
            "rather than relabeling from the end-year integer",
        )
    if any(upper.startswith(prefix) for prefix in _PROVENANCE_PREFIXES):
        return ("provenance", "provenance column; never filter or group on it")
    if upper.startswith("_PROV") or upper in {"_SOURCE", "_FETCHED_AT", "_ENTITY"}:
        return ("provenance", "provenance column; never filter or group on it")
    if upper == "_SEASON":
        return ("season", "the season these rows describe; filter on this")
    for prefix, entry in _COLUMN_PREFIX_UNITS:
        if upper.endswith(prefix):
            return entry
    if upper in _COLUMN_UNITS:
        return _COLUMN_UNITS[upper]
    for suffix in _COLUMN_SUFFIXES:
        if upper.endswith(suffix):
            return (f"total_{suffix.lstrip('_').lower()}",
                    "season total, not per game")
    return ("", "")


def _warehouse_cache_key() -> str:
    store = _pkg().store
    return str(getattr(store, "DB_PATH", "") or "")


def _get_warehouse_schema(con=None) -> tuple[list[str], dict[str, dict[str, dict]]]:
    now = _time.monotonic()
    at = float(_schema_cache.get("at") or 0.0)
    if (now - at < _SCHEMA_TTL_S and _schema_cache.get("present")
            and _schema_cache.get("db") == _warehouse_cache_key()):
        _schema_cache_stats["hits"] += 1
        return (list(_schema_cache["present"]),
                {k: dict(v) for k, v in
                 _schema_cache["cols"].items()})
    _schema_cache_stats["misses"] += 1
    owns_connection = con is None
    if con is None:
        con = _pkg().store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        present = [t for t in _SQL_TABLES if t in tables]
        cols: dict[str, dict[str, dict[str, str]]] = {}
        for t in present:
            cols[t] = {}
            for row in con.execute(
                    f"PRAGMA table_info({t})").fetchall():
                unit, note = _column_semantics(t, row[1])
                cols[t][row[1]] = {
                    "type": _compact_type(str(row[2])), "unit": unit, "note": note}
    finally:
        if owns_connection:
            con.close()
    _schema_cache["at"] = now
    _schema_cache["db"] = _warehouse_cache_key()
    _schema_cache["present"] = present
    _schema_cache["cols"] = cols
    return (list(present),
            {k: dict(v) for k, v in cols.items()})


class SqlReadonlyError(ValueError):
    pass


class SqlValidationError(ValueError):
    def __init__(self, message, line=None, column=None, parser_message=None):
        super().__init__(message)
        self.line = line
        self.column = column
        self.parser_message = parser_message


_SELECT_RE = _re_mod.compile(r"(?i)^\s*(select|with)\b")
_WRITE_RE = _re_mod.compile(
    r"(?i)\b(insert|update|delete|drop|alter|create|pragma|attach|copy|"
    r"vacuum|detach)\b")
_TABLE_REF_RE = _re_mod.compile(r"(?i)from\s+(\w+)|join\s+(\w+)")

_TABLE_FREE_UNSAFE_NODES = {
    "read_csv", "readcsv", "read_parquet", "read_json", "parquet_scan",
    "csv_scan", "json_scan", "sqlite_scan", "glob",
    "pragma_table_info", "read_blob", "read_text",
}

_VOLATILE_NODE_TYPES = {
    "currentdate": "current_date",
    "currenttime": "current_time",
    "currenttimestamp": "current_timestamp",
    "currentversion": "version",
    "localtime": "localtime",
    "localtimestamp": "localtimestamp",
    "rand": "random",
    "uuid": "uuid",
}
_VOLATILE_FUNCTION_NAMES = {
    "clock_timestamp",
    "current_connection_id",
    "current_date",
    "current_query",
    "current_query_id",
    "current_transaction_id",
    "currval",
    "error",
    "current_localtime",
    "current_localtimestamp",
    "current_time",
    "current_timestamp",
    "gen_random_uuid",
    "get_current_timestamp",
    "localtime",
    "localtimestamp",
    "nextval",
    "now",
    "random",
    "setseed",
    "sleep_ms",
    "statement_timestamp",
    "stats",
    "today",
    "transaction_timestamp",
    "uuid",
    "uuidv4",
    "uuidv7",
    "version",
    "write_log",
}


def sql_volatile_functions(sql: str) -> list[str]:
    try:
        from sqlglot import exp as _sql_exp, parse_one as _parse_one
        statement = _parse_one((sql or "").strip().rstrip(";"), read="duckdb")
    except Exception:
        return []
    found: set[str] = set()
    for node in statement.walk():
        node_name = type(node).__name__.lower()
        if node_name in _VOLATILE_NODE_TYPES:
            found.add(_VOLATILE_NODE_TYPES[node_name])
        if isinstance(node, _sql_exp.Anonymous):
            function_name = str(node.name or "").lower()
            if function_name in _VOLATILE_FUNCTION_NAMES:
                found.add(function_name)
    return sorted(found)


def sql_cacheability(sql: str) -> dict[str, Any]:
    volatile = sql_volatile_functions(sql)
    inputs = ["warehouse_sha256", "implementation_revision"]
    if volatile:
        inputs.append("volatile_execution_context")
    return {
        "cacheable": not volatile,
        "volatile_functions": volatile,
        "invalidation_inputs": inputs,
    }


def _blank_string_literals(sql: str) -> str:
    out = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            j = i + 1
            while j < n:
                if sql[j] == "'":
                    if j + 1 < n and sql[j + 1] == "'":
                        j += 2
                        continue
                    j += 1
                    break
                j += 1
            out.append(" " * (j - i))
            i = j
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _strip_leading_sql_comments(sql: str) -> str:
    s = sql.lstrip()
    while s:
        if s.startswith("--"):
            newline = s.find("\n")
            if newline < 0:
                return ""
            s = s[newline + 1:].lstrip()
        elif s.startswith("/*"):
            close = s.find("*/")
            if close < 0:
                return s
            s = s[close + 2:].lstrip()
        else:
            break
    return s


def _validate_readonly_sql(sql: str, present: set[str]) -> tuple[str, list[str]]:
    sql = _strip_leading_sql_comments((sql or "").strip().rstrip(";").strip())
    if not _SELECT_RE.match(sql):
        raise SqlReadonlyError("only SELECT/WITH queries are allowed")
    if ";" in sql:
        raise SqlReadonlyError("stacked statements are not allowed")
    if _WRITE_RE.search(_blank_string_literals(sql)):
        raise SqlReadonlyError("write operations are not allowed")
    from sqlglot import exp as _sql_exp, parse_one as _parse_one
    from sqlglot.errors import SqlglotError as _SqlglotError
    from sqlglot.optimizer.scope import (
        Scope as _Scope,
        traverse_scope as _traverse_scope,
    )

    try:
        statement = _parse_one(sql, read="duckdb")
    except _SqlglotError as exc:
        detail = exc.errors[0] if getattr(exc, "errors", None) else {}
        parser_message = _re_mod.sub(r"\x1b\[[0-9;]*m", "", str(exc))
        raise SqlValidationError("invalid SQL syntax", detail.get("line"), detail.get("col"), parser_message) from exc
    present_by_lower = {name.lower(): name for name in present}
    used = set()
    for scope in _traverse_scope(statement):
        for source in scope.sources.values():
            if isinstance(source, _Scope):
                continue
            if (not isinstance(source, _sql_exp.Table) or source.db
                    or source.catalog or not source.name):
                raise ValueError("unknown or unavailable tables")
            used.add(present_by_lower.get(source.name.lower(), source.name))
    if not used:
        unsafe = {type(node).__name__.lower() for node in statement.walk()}
        unsafe |= {
            str(node.name).lower()
            for node in statement.walk()
            if isinstance(node, _sql_exp.Anonymous)
        }
        if unsafe & _TABLE_FREE_UNSAFE_NODES:
            raise ValueError("unknown or unavailable tables")
    elif not used.issubset(present):
        rejected = sorted(used - present)
        suffix = f": {', '.join(rejected)}" if rejected else ""
        raise ValueError(f"unknown or unavailable tables{suffix}")
    return sql, sorted(used)


def _execute_with_timeout(con, sql: str, timeout_s: float):
    out: dict[str, Any] = {}

    def _run() -> None:
        try:
            rel = con.execute(sql)
            out["result"] = ([d[0] for d in con.description], rel.fetchall())
        except Exception as exc:
            out["error"] = exc

    th = _threading.Thread(target=_run, daemon=True)
    th.start()
    th.join(timeout_s)
    if th.is_alive():
        try:
            con.interrupt()
        except Exception:
            pass
        th.join(min(5.0, timeout_s))
        con.close()
        raise TimeoutError(f"query exceeded {timeout_s:g}s")
    if "error" in out:
        raise out["error"]
    return out["result"]


def _sql_execution_fields(exc: Exception) -> dict[str, Any]:
    text = str(exc) or type(exc).__name__
    fields: dict[str, Any] = {
        "error": text[:4000],
        "error_kind": "execution",
        "error_type": type(exc).__name__,
    }
    match = _re_mod.search(r"(?m)^LINE (\d+): .*\n( *)\^", text)
    if match:
        fields["error_line"] = int(match.group(1))
        fields["error_column"] = len(match.group(2)) + 1
    return fields


def _sql_validation_fields(exc: ValueError) -> dict[str, Any]:
    kind = "read_only" if isinstance(exc, SqlReadonlyError) else "validation"
    fields: dict[str, Any] = {
        "error": str(exc),
        "error_kind": kind,
        "error_type": type(exc).__name__,
    }
    line = getattr(exc, "line", None)
    column = getattr(exc, "column", None)
    parser_message = getattr(exc, "parser_message", None)
    if isinstance(line, int):
        fields["error_line"] = line
    if isinstance(column, int):
        fields["error_column"] = column
    if isinstance(parser_message, str) and parser_message:
        fields["parser_message"] = parser_message[:4000]
    return fields


def _limited_result_dicts(names: list[str], rows: list[tuple], row_limit: int) -> tuple[list[dict], bool]:
    import json as _json_mod
    dicts = [dict(zip(names, r)) for r in rows[:row_limit]]
    bytes_capped = False
    if len(_json_mod.dumps(dicts[:1], default=str)) > RERUN_RESULT_BYTES and dicts:
        dicts = [dicts[0]]
        bytes_capped = True
    elif dicts:
        while len(_json_mod.dumps(dicts, default=str)) > RERUN_RESULT_BYTES and len(dicts) > 1:
            dicts = dicts[: len(dicts) // 2] or dicts[:1]
        if len(dicts) < min(len(rows), row_limit):
            bytes_capped = True
    return dicts, bytes_capped


def _remapped_execution_fields(exc: Exception, wrapper_prefix: str) -> dict[str, Any]:
    fields = _sql_execution_fields(exc)
    if fields.get("error_line") == 1 and isinstance(fields.get("error_column"), int):
        fields["error_column"] = max(1, fields["error_column"] - len(wrapper_prefix))
    return fields


def _page_count_sql(sql: str) -> str:
    return f"SELECT COUNT(*) AS total_rows FROM ({sql}) AS dime_sql_count"


def _page_window_sql(sql: str, offset: int, limit: int) -> str:
    return f"SELECT * FROM ({sql}) AS dime_sql_page LIMIT {limit} OFFSET {offset}"


async def rerun_sql_page(sql: str, offset: int = 0, limit: int = 50) -> dict[str, Any]:
    from ...query import _duplicate_output_error, _duplicate_output_name

    if not isinstance(offset, int) or offset < 0 or not isinstance(limit, int) or limit < 1 or limit > RERUN_ROW_CAP:
        return {"tool": "rerun_sql", "ok": False, "error": "invalid pagination bounds", "error_kind": "validation", "error_type": "ValueError"}
    pkg = _pkg()
    sql = (sql or "").strip()
    from ._helpers import _warehouse_tables
    con = pkg.store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        present = tables & set(pkg._SQL_TABLES)
        if not present:
            return {"tool": "rerun_sql", "ok": False, "error": "warehouse empty", "error_kind": "unavailable", "error_type": "WarehouseError"}
        sql, validated_tables = pkg._validate_readonly_sql(sql, present)
    except ValueError as vexc:
        return {"tool": "rerun_sql", "ok": False, **_sql_validation_fields(vexc)}
    except Exception as exc:
        return {"tool": "rerun_sql", "ok": False, **_sql_execution_fields(exc)}
    finally:
        con.close()

    con = pkg.store.connect(read_only=True)
    t0 = _time.time()
    try:
        _count_names, count_rows = pkg._execute_with_timeout(con, _page_count_sql(sql), RERUN_TIMEOUT_S)
        total_rows = int(count_rows[0][0]) if count_rows else 0
    except Exception as exc:
        return {"tool": "rerun_sql", "ok": False, "sql": sql, **_remapped_execution_fields(exc, "SELECT COUNT(*) AS total_rows FROM (")}
    try:
        names, rows = pkg._execute_with_timeout(con, _page_window_sql(sql, offset, limit), RERUN_TIMEOUT_S)
    except Exception as exc:
        return {"tool": "rerun_sql", "ok": False, "sql": sql, **_remapped_execution_fields(exc, "SELECT * FROM (")}
    finally:
        con.close()
    duplicate = _duplicate_output_name(names)
    if duplicate is not None:
        return {"tool": "rerun_sql", "ok": False,
                "error": _duplicate_output_error(duplicate),
                "error_kind": "validation",
                "error_type": "DuplicateColumnError",
                "sql": sql}
    dicts, bytes_capped = _limited_result_dicts(names, rows, limit)
    truncated = offset + len(rows) < total_rows
    return {"tool": "rerun_sql", "ok": True,
            "columns": names,
            "rows": dicts,
            "tables": validated_tables,
            "sql": sql,
            "cacheability": sql_cacheability(sql),
            "capped": truncated or bytes_capped,
            "bytes_capped": bytes_capped,
            "total_rows": total_rows,
            "offset": offset,
            "limit": limit,
            "returned_rows": len(rows),
            "ms": int((_time.time() - t0) * 1000)}


async def rerun_sql(sql: str) -> dict[str, Any]:
    from ...query import _duplicate_output_error, _duplicate_output_name

    pkg = _pkg()
    sql = (sql or "").strip()
    from ._helpers import _warehouse_tables
    con = pkg.store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
    except Exception as exc:
        con.close()
        return {"tool": "rerun_sql", "ok": False,
                "error": str(exc)[:160]}
    present = tables & set(pkg._SQL_TABLES)
    if not present:
        con.close()
        return {"tool": "rerun_sql", "ok": False,
                "error": "warehouse empty"}
    try:
        sql, validated_tables = pkg._validate_readonly_sql(sql, present)
    except ValueError as vexc:
        con.close()
        return {"tool": "rerun_sql", "ok": False, "error": str(vexc)[:160]}
    t0 = _time.time()
    try:
        names, rows = pkg._execute_with_timeout(con, sql, RERUN_TIMEOUT_S)
    except Exception as exc:
        return {"tool": "rerun_sql", "ok": False, "error": str(exc)[:160],
                "sql": sql}
    finally:
        con.close()
    duplicate = _duplicate_output_name(names)
    if duplicate is not None:
        return {"tool": "rerun_sql", "ok": False,
                "error": _duplicate_output_error(duplicate),
                "sql": sql}
    capped = len(rows) > RERUN_ROW_CAP
    import json as _json_mod
    dicts = [dict(zip(names, r)) for r in rows[:RERUN_ROW_CAP]]
    bytes_capped = False
    if len(_json_mod.dumps(dicts[:1], default=str)) > RERUN_RESULT_BYTES and dicts:
        dicts = [dicts[0]]
        bytes_capped = True
    elif dicts:
        while len(_json_mod.dumps(dicts, default=str)) > RERUN_RESULT_BYTES and len(dicts) > 1:
            dicts = dicts[: len(dicts) // 2] or dicts[:1]
        if len(dicts) < min(len(rows), RERUN_ROW_CAP):
            bytes_capped = True
    return {"tool": "rerun_sql", "ok": True,
            "columns": names,
            "rows": dicts,
            "tables": validated_tables,
            "sql": sql,
            "cacheability": sql_cacheability(sql),
            "capped": capped or bytes_capped,
            "bytes_capped": bytes_capped,
            "total_rows": len(rows),
            "ms": int((_time.time() - t0) * 1000)}
