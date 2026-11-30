import difflib
import re
from typing import Any

import sqlglot
from sqlglot import exp as _exp

_MISSING_COLUMN_RES = (
    re.compile(r'Referenced column "([^"]+)" not found', re.IGNORECASE),
    re.compile(r'column "([^"]+)" not found', re.IGNORECASE),
)
_UNKNOWN_TABLE_RES = (
    re.compile(r'Table with name "?([A-Za-z0-9_]+)"? does not exist', re.IGNORECASE),
    re.compile(r'no such table:?\s*([A-Za-z0-9_]+)', re.IGNORECASE),
    re.compile(r'unknown or unavailable tables:?\s*([A-Za-z0-9_,\s]+)', re.IGNORECASE),
)
_ERROR_GATE_TOKENS = (
    "not found",
    "does not exist",
    "no such table",
    "binder error",
    "catalog error",
    "unavailable tables",
    "syntax error",
    "parser error",
    "parameter",
    "placeholder",
)
_SYNTAX_RES = (
    re.compile(r'syntax error at or near\s+"([^"]+)"', re.IGNORECASE),
    re.compile(r'syntax error at or near\s+(\S+)', re.IGNORECASE),
)
_PARAM_RES = (
    re.compile(r'values were not provided for parameter', re.IGNORECASE),
    re.compile(r'bound parameters? does not match|unexpected prepared parameter', re.IGNORECASE),
)
_MAX_HINT_TABLES = 4
_MAX_HINT_COLUMNS = 40
_MAX_COLUMN_MATCHES = 12
_MAX_DECLARED_TABLES = 48

_TABLE_CONSTANTS: dict[str, dict[str, Any]] = {
    "silver_hist_shots": {
        "season_type_id": (
            "2=regular season, 4=playoffs, 5=play-in, 6=in-season tournament; "
            "seasons before 2025-26 store NULL (regular-season games only)"
        ),
        "corner_3": "ABS(x_legacy)>=220 AND y_legacy<=92.5",
        "above_the_break_3": "shot_value=3 AND NOT (ABS(x_legacy)>=220 AND y_legacy<=92.5)",
        "rim": "shot_distance<=4",
        "midrange": "shot_value=2 AND shot_distance>4",
        "coords": "x_legacy,y_legacy are in tenths of feet",
    },
    "silver_shots": {
        "SHOT_ZONE_BASIC": (
            "'Left Corner 3','Right Corner 3','Above the Break 3','Mid-Range',"
            "'Restricted Area','In The Paint (Non-RA)','Backcourt'"
        ),
        "corner_3": "SHOT_ZONE_BASIC in ('Left Corner 3','Right Corner 3')",
        "rim": "SHOT_ZONE_BASIC='Restricted Area'",
        "midrange": "SHOT_ZONE_BASIC='Mid-Range'",
        "above_the_break_3": "SHOT_ZONE_BASIC='Above the Break 3'",
    },
    "silver_zone_splits": {
        "ZONE": "'0-3ft','3-10ft','10-16ft','16ft-3P','3P'",
    },
    "silver_clutch": {
        "GROUP_SET": "filter GROUP_SET='Players' for player rows; other group sets multiplex the table",
    },
    "silver_draft_boards": {
        "ORDER": (
            'ORDER is a reserved word — always quote it as "ORDER"; it is the rank column '
            "(there is no PROSPECT_RANK/RANK column)"
        ),
        "BOARD": "'big_board' or 'mock_draft' — one row per prospect per board type; join/filter on BOARD",
        "_season": "string end-year like '2027' (not '2026-27')",
    },
    "silver_prospect_stats": {
        "_season": "string end-year like '2027' (not '2026-27'); college box-score production per prospect",
    },
    "silver_hist_lineups": {
        "season": (
            "int end-year (2023 means 2022-23) — for '2022-23' style strings use the _season column instead; "
            "the team column is team_abbreviation"
        ),
        "season_type": "'regular-season' or 'playoffs' (lowercase-hyphenated)",
    },
    "silver_hist_gamelogs": {
        "season": (
            "int end-year (2023 means 2022-23) — for '2022-23' style strings use the _season column instead; "
            "the team column is team_abbreviation"
        ),
        "season_type": "'regular-season' or 'playoffs' (lowercase-hyphenated)",
    },
    "silver_lineups": {
        "GROUP_ID": "hyphen-joined player ids, uppercase — there is no lineup_id/lineup_name; GROUP_NAME is the hyphen-joined player names",
        "MEASURE": (
            "'advanced' rows carry OFF_RATING/DEF_RATING/NET_RATING/POSS/PIE; 'base' rows carry counting stats with NULL ratings — "
            "always filter MEASURE='advanced' for rating screens or the result is mostly NULLs"
        ),
        "shape": "multiplexed — the same unit appears once per MEASURE slice and can repeat within a season; dedupe with DISTINCT or GROUP BY group_name when counting units",
    },
    "silver_boxscores": {
        "columns": (
            "camelCase: teamTricode (not team_abbreviation), firstName/familyName (not player_name), "
            "minutes, fieldGoalsMade, threePointersMade; GAME_ID/TEAM_ID/PLAYER_ID are uppercase"
        ),
        "minutes": "VARCHAR in 'MM:SS' format (e.g. '36:36') — parse or CAST parts, never direct numeric math",
    },
}


def _constants_for_tables(table_names: list[str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name in table_names:
        consts = _TABLE_CONSTANTS.get(str(name))
        if consts:
            out[str(name)] = dict(consts)
    return out


def _warehouse_columns() -> dict[str, Any]:
    try:
        from shared.tools.league import _get_warehouse_schema
        _present, columns = _get_warehouse_schema()
    except Exception:
        return {}
    return columns if isinstance(columns, dict) else {}


def _column_names(entry: Any) -> list[str]:
    if isinstance(entry, dict):
        return [str(k) for k in entry.keys()]
    if isinstance(entry, (list, tuple)):
        names = []
        for item in entry:
            if isinstance(item, str):
                names.append(item)
            elif isinstance(item, dict):
                name = item.get("name") or item.get("column")
                if name:
                    names.append(str(name))
        return names
    return []


def _first_capture(patterns: tuple[re.Pattern, ...], text: str) -> str:
    for pattern in patterns:
        match = pattern.search(text)
        if match:
            return match.group(1).strip()
    return ""


def _referenced_tables(sql: str, columns: dict[str, Any]) -> list[str]:
    found = []
    for name in columns.keys():
        pattern = r"(?<![A-Za-z0-9_])" + re.escape(str(name)) + r"(?![A-Za-z0-9_])"
        if re.search(pattern, sql, re.IGNORECASE):
            found.append(str(name))
    return found[:_MAX_HINT_TABLES]


def _column_matches(name: str, columns: dict[str, Any]) -> list[str]:
    exact = []
    pool: dict[str, str] = {}
    for table, entry in columns.items():
        for col in _column_names(entry):
            key = col.lower()
            pool.setdefault(key, f"{table}.{col}")
            if key == name.lower():
                exact.append(f"{table}.{col}")
    if exact:
        return sorted(exact)[:_MAX_COLUMN_MATCHES]
    close = difflib.get_close_matches(name.lower(), sorted(pool.keys()), n=_MAX_COLUMN_MATCHES, cutoff=0.75)
    return [pool[key] for key in close]


def collect_unresolvable_columns(sql: str, columns: dict[str, Any]) -> list[dict[str, Any]]:
    if not sql or not columns:
        return []
    schema = {
        str(table).lower(): {name.lower() for name in _column_names(entry)}
        for table, entry in columns.items()
    }
    try:
        parsed = sqlglot.parse_one(sql, read="duckdb")
    except Exception:
        return []
    alias_map: dict[str, str] = {}
    real_tables: set[str] = set()
    for tbl in parsed.find_all(_exp.Table):
        if tbl.db or tbl.catalog:
            continue
        key = tbl.name.lower()
        if key in schema:
            real_tables.add(key)
            alias = (tbl.alias_or_name or "").lower()
            if alias:
                alias_map[alias] = key
    if not real_tables:
        return []
    excluded: set[str] = set()
    for node in parsed.find_all(_exp.Alias):
        if node.alias:
            excluded.add(node.alias.lower())
    for cte in parsed.find_all(_exp.CTE):
        if cte.alias:
            excluded.add(cte.alias.lower())
    bad: list[dict[str, Any]] = []
    seen: set[tuple[str, str | None]] = set()
    for col in parsed.find_all(_exp.Column):
        cname = col.name.lower()
        if not cname or cname in excluded:
            continue
        table_hint: str | None = None
        invalid = False
        if col.table:
            tref = col.table.lower()
            if tref in alias_map:
                real = alias_map[tref]
                if cname not in schema[real]:
                    invalid = True
                    table_hint = real
        elif not any(cname in schema[t] for t in real_tables):
            invalid = True
        if not invalid:
            continue
        dedup_key = (cname, table_hint)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        entry: dict[str, Any] = {"column": col.name}
        if table_hint:
            entry["not_in_table"] = table_hint
            close = difflib.get_close_matches(cname, sorted(schema[table_hint]), n=4, cutoff=0.6)
            if close:
                entry["close_matches"] = close
        else:
            matches = _column_matches(col.name, columns)
            if matches:
                entry["tables_with_column"] = matches[:6]
        bad.append(entry)
    return bad[:8]


def schema_hint_for_sql_failure(sql: str, res: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(res, dict) or res.get("ok"):
        return None
    error_text = str(res.get("error") or "")
    low = error_text.lower()
    if not any(token in low for token in _ERROR_GATE_TOKENS):
        return None
    columns = _warehouse_columns()
    if not columns:
        return None
    hint: dict[str, Any] = {}
    referenced = _referenced_tables(sql or "", columns)
    if referenced:
        hint["referenced_tables"] = {
            name: _column_names(columns[name])[:_MAX_HINT_COLUMNS] for name in referenced
        }
        constants = _constants_for_tables(referenced)
        if constants:
            hint["table_constants"] = constants
    missing_column = _first_capture(_MISSING_COLUMN_RES, error_text)
    if missing_column:
        matches = _column_matches(missing_column, columns)
        if matches:
            hint["missing_column"] = missing_column
            hint["tables_with_column"] = matches
    if "not found in from clause" in low or "does not have a column" in low or "binder error" in low:
        unresolved = collect_unresolvable_columns(sql or "", columns)
        if len(unresolved) > 0:
            hint["unresolved_columns"] = unresolved
            if len(unresolved) > 1:
                hint["fix_all_at_once"] = (
                    "every invalid column in this query is listed in unresolved_columns — correct ALL of "
                    "them in one rewrite instead of resubmitting after each single-column binder error"
                )
    unknown_table_text = _first_capture(_UNKNOWN_TABLE_RES, error_text)
    if unknown_table_text:
        unknown_names = [part.strip() for part in re.split(r"[,\s]+", unknown_table_text) if part.strip()]
        declared = sorted(str(name) for name in columns.keys())
        declared_by_lower = {name.lower(): name for name in declared}
        similar = []
        for name in unknown_names[:_MAX_HINT_TABLES]:
            for match in difflib.get_close_matches(name.lower(), list(declared_by_lower.keys()), n=3, cutoff=0.6):
                similar.append(declared_by_lower[match])
        hint["unknown_tables"] = unknown_names[:_MAX_HINT_TABLES]
        hint["similar_tables"] = similar[:6]
        if len(hint["similar_tables"]) == 0 and len(declared) <= _MAX_DECLARED_TABLES:
            hint["declared_tables"] = declared
    if any(rx.search(error_text) for rx in _PARAM_RES):
        hint["parameter_error"] = {
            "rule": "sql_exec takes a raw SQL string - placeholders cannot be bound",
            "fix": "inline the values as SQL literals (quote strings, keep numbers bare) and resubmit without `?` or $N placeholders",
            "example": "sql_exec(\"select PLAYER_NAME, SALARY_2026_27 from silver_salaries where TEAM = 'BOS'\")",
        }
    token = _first_capture(_SYNTAX_RES, error_text)
    if token:
        entry: dict[str, Any] = {
            "offending_token": token,
            "fix": "fix or remove the clause containing this token; check quoting, keyword order, and trailing commas",
        }
        idx = (sql or "").lower().find(token.lower())
        if idx >= 0:
            entry["clause"] = sql[max(0, idx - 60):idx + len(token) + 60].strip()
        hint["syntax_error"] = entry
    if not hint:
        return None
    return hint


def _result_rows(res: dict[str, Any]) -> list[Any]:
    rows = res.get("rows")
    if isinstance(rows, list):
        return rows
    if isinstance(rows, dict):
        return [rows] if rows else []
    return []


def schema_hint_for_sql_empty(sql: str, res: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(res, dict) or not res.get("ok"):
        return None
    if _result_rows(res):
        return None
    columns = _warehouse_columns()
    if not columns:
        return None
    referenced = _referenced_tables(sql or "", columns)
    if not referenced:
        return None
    hint: dict[str, Any] = {
        "empty_result": (
            "query ran but returned 0 rows; check filter values against the "
            "column domains below (encodings, enum values, NULL semantics) "
            "before assuming the data is absent"
        ),
        "referenced_tables": {
            name: _column_names(columns[name])[:_MAX_HINT_COLUMNS] for name in referenced
        },
    }
    constants = _constants_for_tables(referenced)
    if constants:
        hint["table_constants"] = constants
    if any(name.startswith("silver_hist_") for name in referenced):
        hint["season_keying"] = (
            "silver_hist_* tables key seasons two ways: the varchar `_season` label ('2024-25') and the int "
            "`season` end-year (2025 for 2024-25) — filter `_season = '2024-25'` (quoted) or `season = 2025` "
            "(int end-year, never the start year); try both forms exactly before concluding a season is missing"
        )
    filtered = _filtered_columns(sql or "", columns, referenced)
    if filtered:
        hint["filter_resolution"] = {
            "filtered_columns": filtered,
            "resolve": (
                "an equality or LIKE filter returned nothing — resolve the stored values before "
                "guessing variants: SELECT DISTINCT <column> (or WHERE <column> LIKE '%<surname-or-prefix>%') "
                "on the referenced table to see the actual encodings (diacritics, abbreviations, "
                "season codes), then apply the exact stored value"
            ),
        }
    like_filters = re.findall(r"(?i)\b(like|ilike)\s+('[^']*')", sql or "")
    exact_name = re.search(r"(?i)\b\w*name\w*\s*=\s*'[^']+'", sql or "")
    uses_case_sensitive_like = any(kind.lower() == "like" for kind, _ in like_filters)
    if (like_filters or exact_name) and re.search(r"(?i)\b\w*name\w*|player", sql or ""):
        note = (
            "stored player names carry diacritics and exact casing — 'Nikola Jokić', 'Luka Dončić', "
            "'Kristaps Porziņģis' — so an unaccented pattern like '%Jokic%' matches nothing, and LIKE "
            "(unlike ILIKE) is case-sensitive on top"
        )
        recipes = (
            "match a short unaccented lowercase prefix with ILIKE — accents almost never hit the first "
            "letters: ILIKE '%joki%' matches Jokić, '%donc%' matches Dončić, '%porzi%' matches Porziņģis; "
            "never include suffixes in the pattern ('Reggie Bullock Jr.', 'Bobby Portis Jr.' — '%portis%' "
            "matches both); when nothing still matches run SELECT DISTINCT player_name ... ILIKE '%surname%' "
            "and copy the exact stored spelling"
        )
        hint["name_matching"] = {
            "why_empty": note + (", and this query uses case-sensitive LIKE" if uses_case_sensitive_like else ""),
            "recipe": recipes,
        }
    return hint


_FILTER_RE = re.compile(
    r"(?P<col>[A-Za-z_][A-Za-z0-9_.]*)\s*(?:=|!=|<>|LIKE|ILIKE|IN\s*\()", re.IGNORECASE
)


def _filtered_columns(sql: str, columns: dict[str, Any], referenced: list[str]) -> list[str]:
    known = {c.lower() for name in referenced for c in _column_names(columns[name])}
    out: list[str] = []
    for m in _FILTER_RE.finditer(sql):
        col = m.group("col").rsplit(".", 1)[-1]
        if col.lower() in known and col not in out:
            out.append(col)
    return out[:8]


_AGGREGATE_RE = re.compile(r"\b(sum|avg|count|min|max)\s*\(|\bgroup\s+by\b", re.IGNORECASE)
_MINUTES_MATH_RE = re.compile(
    r"\b(sum|avg|min|max)\s*\(\s*(?:distinct\s+)?(?:\w+\.)?minutes\b"
    r"|\bminutes\b\s*[+*/\-]"
    r"|[+*/\-]\s*\bminutes\b",
    re.IGNORECASE,
)


def grain_warning_for_sql(sql: str, res: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(res, dict) or not res.get("ok"):
        return None
    if not sql:
        return None
    low = sql.lower()
    warnings: list[str] = []
    if _AGGREGATE_RE.search(sql):
        uses_hist_lineups = "silver_hist_lineups" in low
        uses_dash_lineups = bool(re.search(r"\bsilver_lineups\b", low)) and not uses_hist_lineups
        if uses_hist_lineups:
            missing = [name for name in ("measure_type", "per_mode") if name not in low]
            if missing:
                warnings.append(
                    "silver_hist_lineups is multiplexed by measure_type x per_mode — this query aggregates "
                    f"without filtering {' and '.join(missing)}, so rows fan out up to ~7-12x and every "
                    "minute/possession sum is inflated; the canonical counting slice is "
                    "measure_type='advanced' AND per_mode='totals' (or per_mode='pergame' for per-game rates), "
                    "never sum across variants"
                )
        if uses_dash_lineups:
            missing = []
            if "group_set" not in low:
                missing.append("GROUP_SET (mixes 2/3/4/5-man units into one pool)")
            if "measure" not in low:
                missing.append("MEASURE ('advanced' rows carry the ratings; 'base' rows are mostly NULL ratings)")
            if missing:
                warnings.append(
                    "silver_lineups multiplexes groupings — this query aggregates without filtering "
                    + " and ".join(missing)
                    + "; unfiltered results mix incompatible units and measures, so lineup counts, minute sums and rating pools are meaningless"
                )
    if "join" in low:
        if "silver_boxscores" in low and "silver_hist_shots" in low:
            warnings.append(
                "cross-grain join fan-out: silver_boxscores is one row per player-game while silver_hist_shots "
                "is one row per shot event — a raw join multiplies every boxscore stat by the shot count; "
                "aggregate the finer side to the join key in a CTE first, and compare the joined row count "
                "against pre-join counts to prove no fan-out"
            )
        if "silver_hist_gamelogs" in low and "silver_boxscores" in low:
            warnings.append(
                "mixed-grain join fan-out: silver_hist_gamelogs is one row per team-game while silver_boxscores "
                "is one row per player-game — joining on game_id alone doubles every player row; the join key "
                "must carry the full grain of both sides (game_id plus team/player keys), with the row-count "
                "check against pre-join counts as proof"
            )
    if "silver_boxscores" in low and _MINUTES_MATH_RE.search(sql):
        warnings.append(
            "silver_boxscores.minutes is VARCHAR in 'MM:SS' format — numeric math on it is garbage "
            "(string comparison or silent junk); parse with CAST(split_part(minutes,':',1) AS INTEGER) "
            "+ CAST(split_part(minutes,':',2) AS DOUBLE)/60 or similar before aggregating"
        )
    if not warnings:
        return None
    return {
        "grain_warning": warnings,
        "verdict": (
            "the rows returned are real but the query grain is wrong — recompute with the filters or parsing "
            "described above before using these numbers in the answer"
        ),
    }
