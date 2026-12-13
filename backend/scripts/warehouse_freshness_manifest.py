import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

from shared.freshness import table_data_through

TABLE_PREFIXES = ("silver_", "gold_")
SEASON_LABEL = re.compile(r"^\d{4}-\d{2}$")
DAILY_IN_SEASON = "daily in season"
SCHEMA_VERSION = 1


def _freshness_rules():
    try:
        from shared.tools.league.briefings import FRESHNESS_RULES
        return dict(FRESHNESS_RULES)
    except Exception:
        return {}


def _parse_ts(raw):
    if raw is None:
        return None
    try:
        ts = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return ts


def _season_column(cols):
    for candidate in ("_season", "season", "SEASON"):
        if candidate in cols:
            return candidate
    return None


def collect_table(con, table, rules, current_season, as_of):
    cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
    row_count = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
    entry = {
        "table": table,
        "row_count": row_count,
        "seasons": {},
        "season_min": None,
        "season_max": None,
        "data_through": table_data_through(con, table, cols),
        "max_fetched_at": None,
        "age_hours": None,
        "freshness_rule": "unknown",
        "stale": None,
        "expects_current_season": False,
        "has_current_season": None,
        "violations": [],
    }
    scol = _season_column(cols)
    if scol:
        pairs = con.execute(
            f'SELECT "{scol}", COUNT(*) FROM "{table}" GROUP BY 1 ORDER BY 1'
        ).fetchall()
        seasons = {str(label): n for label, n in pairs if label is not None}
        entry["seasons"] = seasons
        tagged = sorted(s for s in seasons if SEASON_LABEL.match(s))
        if tagged:
            entry["season_min"] = tagged[0]
            entry["season_max"] = tagged[-1]
    if "_fetched_at" in cols:
        raw_max = con.execute(
            f'SELECT MAX("_fetched_at") FROM "{table}" WHERE "_fetched_at" IS NOT NULL'
        ).fetchone()[0]
        fetched = _parse_ts(raw_max)
        if fetched is not None:
            entry["max_fetched_at"] = fetched.isoformat()
            if as_of is not None:
                entry["age_hours"] = round((as_of - fetched).total_seconds() / 3600, 2)
    label, max_age = rules.get(table, ("unknown", None))
    entry["freshness_rule"] = label
    if max_age is not None and entry["age_hours"] is not None:
        entry["stale"] = entry["age_hours"] * 3600 > max_age
    elif max_age is None and label != "unknown":
        entry["stale"] = False
    season_tagged = bool(entry["seasons"]) and any(
        SEASON_LABEL.match(s) for s in entry["seasons"])
    if label == DAILY_IN_SEASON and season_tagged and current_season:
        entry["expects_current_season"] = True
        entry["has_current_season"] = current_season in entry["seasons"]
    if row_count == 0:
        entry["violations"].append("empty")
    if entry["stale"]:
        entry["violations"].append("stale")
    if entry["expects_current_season"] and entry["has_current_season"] is False:
        entry["violations"].append("missing_in_progress_season")
    if label == "unknown":
        entry["violations"].append("no_freshness_rule")
    return entry


def collect_manifest(db_path, current_season=None):
    rules = _freshness_rules()
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        tables = sorted(
            r[0] for r in con.execute("SHOW TABLES").fetchall()
            if r[0].startswith(TABLE_PREFIXES))
        fetched = []
        season_labels = set()
        for table in tables:
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if "_fetched_at" in cols:
                raw = con.execute(
                    f'SELECT MAX("_fetched_at") FROM "{table}"'
                    ' WHERE "_fetched_at" IS NOT NULL').fetchone()[0]
                ts = _parse_ts(raw)
                if ts is not None:
                    fetched.append(ts)
            scol = _season_column(cols)
            if scol:
                for (label,) in con.execute(
                        f'SELECT DISTINCT "{scol}" FROM "{table}"').fetchall():
                    if label and SEASON_LABEL.match(str(label)):
                        season_labels.add(str(label))
        as_of = max(fetched) if fetched else None
        if current_season is None and season_labels:
            current_season = sorted(season_labels)[-1]
        entries = [
            collect_table(con, table, rules, current_season, as_of)
            for table in tables
        ]
    finally:
        con.close()
    violations = {
        e["table"]: e["violations"] for e in entries if e["violations"]}
    return {
        "schema_version": SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "freshness_rules_loaded": bool(rules),
        "warehouse": str(db_path),
        "as_of": as_of.isoformat() if as_of else None,
        "current_season": current_season,
        "table_count": len(entries),
        "tables": {e["table"]: e for e in entries},
        "violations": violations,
        "violation_count": sum(len(v) for v in violations.values()),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Emit a machine-readable freshness/coverage manifest for the warehouse")
    parser.add_argument("--warehouse", default=os.environ.get("DIME_WAREHOUSE") or str(
        Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"))
    parser.add_argument("--out", default=None)
    parser.add_argument("--current-season", default=None)
    args = parser.parse_args(argv)
    manifest = collect_manifest(args.warehouse, args.current_season)
    payload = json.dumps(manifest, indent=1, sort_keys=True) + "\n"
    if args.out:
        Path(args.out).write_text(payload, encoding="utf-8")
    else:
        sys.stdout.write(payload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
