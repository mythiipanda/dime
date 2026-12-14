import os
import re
from typing import Any

from langchain_core.tools import tool

from .common import (
    call_sync,
    finish_strict_rows,
    sanitize_for_wire,
)
from .errors import enrich_error
from .python_preflight import ast_import_violations
from .sql_hints import grain_warning_for_sql, schema_hint_for_sql_empty, schema_hint_for_sql_failure


def _normalize_sql_result(res: dict[str, Any]) -> dict[str, Any]:
    rows = res.get("rows")
    if not res.get("ok"):
        res["rows"] = []
        res["columns"] = []
    elif not isinstance(rows, list):
        res["ok"] = False
        message = f"sql_exec returned {type(rows).__name__} rows, expected a list"
        upstream_error = res.get("error")
        res["error"] = (
            f"{upstream_error}; {message}"
            if isinstance(upstream_error, str) and upstream_error
            else message
        )
        res["rows"] = []
        res["columns"] = []
    else:
        res["rows"] = [r if isinstance(r, dict) else {"value": r} for r in rows]
        cols = res.get("columns")
        res["columns"] = (
            cols if isinstance(cols, list)
            else list(res["rows"][0].keys()) if res["rows"] else []
        )
    res["ok"] = bool(res.get("ok", False))
    if not res["ok"]:
        enrich_error("sql_exec", res)
    return sanitize_for_wire(res)


_RUN_PYTHON_RULES = [
    (r"\bconsole\.(log|error|warn|info|debug)\b",
     "run_python executes Python, not JavaScript",
     "use print(), not console.log"),
    (r"\b(fetchAll|fetchRows|queryAll|fetchOne)\s*\(",
     "no fetchAll/queryAll-style helpers exist in this sandbox",
     "query the warehouse via con.execute(sql).fetchall()"),
    (r"\bfetch\s*\(|\baxios\b|\bXMLHttpRequest\b|\bawait\b|\brequire\s*\(",
     "run_python executes Python, not JavaScript",
     "no fetch/await/require - write synchronous Python"),
    (r"^\s*(const|let|var)\s+\w+",
     "run_python executes Python, not JavaScript",
     "Python uses plain assignment, not const/let/var"),
    (r"=>|\bfunction\s+\w+\s*\(",
     "run_python executes Python, not JavaScript",
     "use def or lambda, not =>/function"),
    (r"\bduckdb\.connect\s*\(",
     "con is provided - never call duckdb.connect()",
     "the provided `con` is the read-only warehouse connection"),
    (r"^\s*con\s*=(?!=)",
     "con is provided - never reassign it",
     "use `con` directly: con.execute(sql).fetchall()"),
    (r"\bsqlite3\b|\.sqlite\b|\.db['\"]|\.duckdb['\"]",
     "the warehouse is already connected via con - no file paths",
     "query silver_* tables on `con`, never open a database file"),
    (r"(?:import|from)\s+dime_analyst\b",
     "dime_analyst is not a package in this sandbox",
     "preloaded: con, pl, np, math, statistics; scientific imports "
     "(scipy, statsmodels, sklearn, matplotlib, duckdb, polars) allowed"),
    (r"(?:import|from)\s+(subprocess|ctypes|multiprocessing|socket|requests|urllib|http)\b",
     "network/process imports are unavailable in the sandbox",
     "allowed imports: scipy, statsmodels, sklearn, matplotlib, duckdb, "
     "polars, json, pathlib + stdlib"),
    (r"^return\b",
     "code runs at module top level - return is a syntax error",
     "assign `out = <value>` or print() the result"),
]


def _run_python_violations(code: str) -> list[dict[str, Any]]:
    violations = []
    if not isinstance(code, str):
        return violations
    for pattern, rule, fix in _RUN_PYTHON_RULES:
        rx = re.compile(pattern)
        for i, line in enumerate(code.split("\n"), start=1):
            if rx.search(line):
                violations.append({"line": i, "rule": rule, "fix": fix,
                                   "code": line.strip()[:200]})
                break
    for violation in ast_import_violations(code):
        key = (violation["line"], violation["rule"])
        if key not in {(row["line"], row["rule"]) for row in violations}:
            violations.append(violation)
    return violations


_SCHEMA_UNKNOWN_CAP = 5
_SCHEMA_NAME_CAP = 120


def _schema_name_suggestions(name: str, columns: dict[str, Any]) -> list[str]:
    from shared.tools.sql_error_hints import ranked_name_matches
    try:
        return ranked_name_matches(str(name)[:_SCHEMA_NAME_CAP], list(columns), limit=3)
    except Exception:
        return []


def _schema_unknown_map(unknown: list[str], columns: dict[str, Any]) -> dict[str, Any]:
    return {
        str(name)[:_SCHEMA_NAME_CAP]: _schema_name_suggestions(name, columns)
        for name in unknown[:_SCHEMA_UNKNOWN_CAP]
    }


def _select_schema_tables(columns: dict[str, Any], tables: list[str] | None) -> tuple[list[str], dict[str, Any] | None, dict[str, Any] | None]:
    if tables is None:
        return list(columns), None, None
    selected: list[str] = []
    unknown: list[str] = []
    for name in dict.fromkeys(tables):
        if name in columns:
            selected.append(name)
        else:
            unknown.append(name)
    if unknown and not selected:
        suggestions = {k: v for k, v in _schema_unknown_map(unknown, columns).items() if v}
        return [], sanitize_for_wire(enrich_error("warehouse_schema", {
            "tool": "warehouse_schema",
            "ok": False,
            "error": (
                "unknown declared table(s) in tables selection: "
                f"{', '.join(unknown[:_SCHEMA_UNKNOWN_CAP])}; omit tables for the full declared schema"
            ),
            "tables": {},
            "columns": [],
            "did_you_mean": suggestions,
        })), None
    if not selected:
        return [], sanitize_for_wire(enrich_error("warehouse_schema", {
            "tool": "warehouse_schema",
            "ok": False,
            "error": (
                "tables selection must name at least one declared table; "
                "omit tables for the full declared schema"
            ),
            "tables": {},
            "columns": [],
        })), None
    notice = _schema_unknown_map(unknown, columns) if unknown else None
    return selected, None, notice


def _wrap_dict_or_list(raw_rows: Any) -> list[dict[str, Any]]:
    if isinstance(raw_rows, list):
        return [r for r in raw_rows if isinstance(r, dict)]
    if isinstance(raw_rows, dict):
        return [raw_rows]
    return []


def _python_rows(res: dict[str, Any]) -> list[dict[str, Any]]:
    raw_rows = res.get("rows")
    if isinstance(raw_rows, list):
        return [r for r in raw_rows if isinstance(r, dict)]
    if isinstance(raw_rows, dict):
        return [raw_rows]
    return [{"printed": str(raw_rows or ""), "out": None}]


def _build_schema_index(
        columns: dict[str, Any],
        spans: dict[str, str],
        selected: list[str],
        ) -> dict[str, Any]:
    return sanitize_for_wire({
        "tool": "warehouse_schema",
        "ok": True,
        "tables": {
            name: {
                "column_count": len(columns[name]),
                "seasons": spans.get(name, "n/a"),
            }
            for name in selected
        },
        "hint": "Pass tables=[...] for column names, units and season encodings.",
        "catalog_scope": {
            "kind": "declared_read_only_tables",
            "exhaustive_warehouse_inventory": False,
            "available_table_count": len(columns),
            "returned_table_count": len(selected),
            "negative_claim_scope": (
                "returned declared table names, column counts and season spans only"
            ),
        },
    })


def _warehouse_schema_result(tables: list[str] | None, table: str | None) -> dict:
    from shared.tools.league import _get_warehouse_schema
    from shared.tools.league.sql_schema import _get_warehouse_season_spans
    from shared.tools.season_semantics import annotate_schema
    if table is not None and not tables:
        tables = [table]
    elif table is not None and isinstance(tables, list):
        tables = tables + [table]
    try:
        _, columns = _get_warehouse_schema()
    except Exception as exc:
        return sanitize_for_wire(enrich_error("warehouse_schema", {
            "tool": "warehouse_schema",
            "ok": False,
            "error": f"warehouse unavailable: {exc}",
            "tables": {},
            "columns": [],
            "catalog_scope": {
                "kind": "declared_read_only_tables",
                "exhaustive_warehouse_inventory": False,
                "available_table_count": 0,
                "returned_table_count": 0,
                "negative_claim_scope": "warehouse unavailable",
            },
        }))
    selected, err, unknown_notice = _select_schema_tables(columns, tables)
    if err is not None:
        return err
    if tables is None:
        spans = _get_warehouse_season_spans(list(columns), columns)
        return _build_schema_index(columns, spans, selected)
    annotated = annotate_schema({"tables": {name: columns[name] for name in selected}})
    if 'silver_hist_lineups' in selected:
        annotated['lineup_variant_policy'] = (
            "Filter season_type (regular-season/playoffs), measure_type "
            "(base/advanced/defense/misc/opponent/scoring/usage), per_mode (totals/pergame). "
            "Default regular-season/base/totals; never sum across variants. "
            "Ratings/pace require matching advanced row on group_id, team_id, _season, season_type, per_mode.")
    annotated["catalog_scope"] = {
        "kind": "declared_read_only_tables",
        "exhaustive_warehouse_inventory": False,
        "available_table_count": len(columns),
        "returned_table_count": len(selected),
        "negative_claim_scope": "returned declared tables and columns only",
    }
    if unknown_notice:
        annotated["unknown_tables"] = unknown_notice
        annotated["partial_selection"] = (
            "schemas returned for the declared tables in the selection only; "
            "unknown_tables names were skipped with ranked did-you-mean suggestions "
            "and are not proof of absence")
    try:
        from shared.tools.data_dictionary import dictionary_for_tables
        dictionary = dictionary_for_tables(selected)
    except Exception:
        dictionary = None
    if dictionary is not None:
        annotated["data_dictionary"] = dictionary
    annotated["tool"] = "warehouse_schema"
    annotated["ok"] = True
    return sanitize_for_wire(annotated)


def register() -> dict[str, Any]:
    from shared.tools.sql_exec import sql_exec as _orig_sql_exec, TABLES
    from shared.tools.league import (
        get_warehouse_freshness as _orig_get_warehouse_freshness,
    )
    try:
        from shared.tools.watchlist import get_watchlist
    except ImportError:
        from backend.shared.tools.watchlist import get_watchlist

    declared_catalog = ", ".join(TABLES)
    schema_description = (
        "Index declared warehouse tables by name, column count and season span. "
        "Pass tables=[...] to read column names, units and season encodings "
        "for specific declared tables; the default is an index, not a catalog. "
        f"Declared table allowlist: {declared_catalog}. "
        "This allowlist names declared tables, not proof of actual table content, "
        "complete warehouse inventory or data freshness. "
        "catalog_scope covers the returned declared tables and columns only, not the full warehouse "
        "inventory; a name absent here is not evidence it is absent everywhere."
    )

    @tool("sql_exec", description=_orig_sql_exec.description)
    async def sql_exec(sql: str) -> dict:
        try:
            res = await _orig_sql_exec.ainvoke({"sql": sql})
            if not isinstance(res, dict):
                res = {"tool": "sql_exec", "ok": False, "error": str(res)}
        except Exception as exc:
            res = {"tool": "sql_exec", "ok": False, "error": f"{type(exc).__name__}: {exc}"}
        hint = schema_hint_for_sql_failure(sql, res)
        if hint is not None:
            table_schema = res.get("table_schema")
            if isinstance(table_schema, dict) and isinstance(hint.get("referenced_tables"), dict):
                remaining = {
                    name: cols
                    for name, cols in hint["referenced_tables"].items()
                    if name not in table_schema
                }
                if remaining:
                    hint["referenced_tables"] = remaining
                else:
                    hint.pop("referenced_tables", None)
            if hint:
                res["schema_hint"] = hint
        empty_hint = schema_hint_for_sql_empty(sql, res)
        if empty_hint is not None:
            res["schema_hint"] = empty_hint
        grain = grain_warning_for_sql(sql, res)
        if grain is not None:
            res["grain_warning"] = grain
        return _normalize_sql_result(res)

    @tool("warehouse_schema", description=schema_description)
    def warehouse_schema(tables: list[str] | None = None, table: str | None = None) -> dict:
        return _warehouse_schema_result(tables, table)

    @tool("get_warehouse_freshness", description=_orig_get_warehouse_freshness.description)
    def get_warehouse_freshness() -> dict:
        res = call_sync(_orig_get_warehouse_freshness, "get_warehouse_freshness", {})
        default_cols = ["table", "rows", "last_fetch", "stale"]
        if not res.get("ok"):
            res["rows"] = []
            res["columns"] = default_cols
            res["ok"] = False
            return sanitize_for_wire(enrich_error("get_warehouse_freshness", res))
        rows = _wrap_dict_or_list(res.get("rows"))
        res["rows"] = rows
        res["columns"] = list(rows[0].keys()) if rows else default_cols
        res["ok"] = True
        return sanitize_for_wire(res)

    @tool("get_dataset", description="Query the Dime Data Engine for standardized silver analytical datasets (standings, leaders, ratings, injuries, player_gamelogs, team_games, scoreboard, shots, lineups, on_off, wowy, four_factors, hustle, combine, playoffs, draft, raptor, player_seasons).")
    def get_dataset(
        name: str,
        season: str = "2026-27",
        player_id: int = 0,
        team_id: int = 0,
        game_id: str = "",
        game_date: str = "",
        stat: str = "PTS",
        ids: str = "",
        player_a: str = "",
        player_b: str = "",
        fmt: str = "json",
    ) -> dict:
        from analyst.dataset_engine import dataset as _run_dataset
        try:
            res = _run_dataset(
                name=name, season=season, player_id=player_id, team_id=team_id,
                game_id=game_id, game_date=game_date, stat=stat, ids=ids,
                player_a=player_a, player_b=player_b, fmt=fmt,
            )
            if not isinstance(res, dict) or res.get("ok") is False:
                err = res.get("error") if isinstance(res, dict) else res
                return sanitize_for_wire(enrich_error("get_dataset", {
                    "ok": False, "tool": "get_dataset", "rows": [], "columns": [],
                    "error": str(err or "Dataset query failed"),
                }))
        except Exception as exc:
            return sanitize_for_wire(enrich_error("get_dataset", {
                "ok": False, "tool": "get_dataset", "rows": [], "columns": [],
                "error": str(exc),
            }))
        rows = res.get("data") if isinstance(res.get("data"), list) else res.get("rows", [])
        if not isinstance(rows, list):
            rows = []
        columns = list(rows[0].keys()) if rows and isinstance(rows[0], dict) else []
        return sanitize_for_wire({
            "ok": True, "tool": "get_dataset", "name": name, "season": season,
            "rows": rows, "columns": columns, "meta": res.get("meta", {}),
        })

    @tool("get_dataset_freshness", description="Query current ingestion freshness and coverage timestamps across all Dime Data Engine silver warehouse tables.")
    def get_dataset_freshness() -> dict:
        from analyst.dataset_engine import datasets_freshness as _run_freshness
        cols = ["table", "rows", "last_fetch", "data_through"]
        try:
            res = _run_freshness()
            if not isinstance(res, dict) or res.get("ok") is False:
                err = res.get("error") if isinstance(res, dict) else res
                return sanitize_for_wire(enrich_error("get_dataset_freshness", {
                    "ok": False, "tool": "get_dataset_freshness", "rows": [],
                    "columns": cols, "error": str(err or "Dataset freshness check failed"),
                }))
        except Exception as exc:
            return sanitize_for_wire(enrich_error("get_dataset_freshness", {
                "ok": False, "tool": "get_dataset_freshness", "rows": [],
                "columns": cols, "error": str(exc),
            }))
        rows = res.get("rows") if isinstance(res.get("rows"), list) else []
        return sanitize_for_wire({
            "ok": True, "tool": "get_dataset_freshness", "rows": rows, "columns": cols,
        })

    _persist_ns = os.environ.get("DIME_PY_PERSIST_NS", "").strip().lower() in ("1", "true", "yes")
    _ns_note = (
        " Variables you assign (dataframes, arrays, fitted models) are kept in this thread's namespace across calls — reuse them by name instead of re-querying; a memory cap applies, so keep only compact aggregate frames."
        if _persist_ns else
        " Nothing persists between calls, and a call that scans a large table (e.g. silver_hist_possessions, silver_hist_shots) repays that scan every time it runs — put the whole load-then-fit pipeline in ONE call, and push row-grain aggregation into a con.execute GROUP BY inside it so Python only fits the small aggregate frame."
    )
    _ns_intro = (
        "Code runs at module top level in this thread's persistent namespace: return results by assigning `out = <value>` or print() (never `return`), and never reassign `con` or call duckdb.connect() — the provided `con` is the warehouse."
        if _persist_ns else
        "Code runs at module top level in a fresh namespace per call: return results by assigning `out = <value>` or print() (never `return`), and never reassign `con` or call duckdb.connect() — the provided `con` is the warehouse."
    )
    @tool("run_python", description="Execute read-only Python code over the warehouse DuckDB connection (con), polars (pl), numpy (np), math, and statistics. Useful for ad-hoc statistical modeling, linear algebra, shrinkage, and aggregations. " + _ns_intro + _ns_note)
    def run_python(code: str) -> dict:
        violations = _run_python_violations(code)
        default_cols = ["printed", "out"]
        if violations:
            return sanitize_for_wire({
                "tool": "run_python", "ok": False,
                "error": "run_python code rejected before execution; fix each "
                         "violation and resubmit",
                "violations": violations,
                "rows": [], "columns": default_cols,
            })
        from shared.tools.shared import run_python as _orig_run_python
        res = call_sync(_orig_run_python, "run_python", {"code": code})
        return finish_strict_rows(
            res, "run_python", default_cols, str(res.get("error") or "Python execution failed"),
            _python_rows,
        )

    return {
        "sql_exec": sql_exec,
        "warehouse_schema": warehouse_schema,
        "get_warehouse_freshness": get_warehouse_freshness,
        "get_watchlist": get_watchlist,
        "get_dataset": get_dataset,
        "get_dataset_freshness": get_dataset_freshness,
        "run_python": run_python,
    }
