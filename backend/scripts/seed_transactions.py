import argparse
import json
import sys
from pathlib import Path

import polars as pl

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from seed_odds import _curl_transport
from shared import store

MOVEMENT_TABLE = "silver_transactions"
MOVEMENT_SOURCE = "nba_official"
FEED_URL = "https://stats.nba.com/js/data/playermovement/NBA_Player_Movement.json"

COLUMNS = ["txn_date", "txn_type", "player", "player_id",
           "team", "team_id", "detail", "group_sort", "additional_sort"]

def season_for_date(date: str) -> str:
    year, month = int(date[:4]), int(date[5:7])
    if month >= 10:
        return f"{year}-{str(year + 1)[2:]}"
    return f"{year - 1}-{str(year)[2:]}"

def fetch_transactions(transport=_curl_transport) -> dict:
    body = transport(FEED_URL, {"Referer": "https://www.nba.com/",
                                "User-Agent": "Mozilla/5.0"}, {})
    payload = json.loads(body)
    try:
        rows = payload["NBA_Player_Movement"]["rows"]
    except (KeyError, TypeError):
        raise ValueError("malformed movement payload: missing rows")
    if not isinstance(rows, list):
        raise ValueError("malformed movement payload: rows is not a list")
    return payload

def map_transactions(payload: dict) -> pl.DataFrame:
    try:
        rows = payload["NBA_Player_Movement"]["rows"]
    except (KeyError, TypeError, AttributeError):
        raise ValueError("malformed movement payload: missing rows")
    if not isinstance(rows, list):
        raise ValueError("malformed movement payload: rows is not a list")
    frame = pl.DataFrame([{
        "txn_date": r["TRANSACTION_DATE"][:10],
        "txn_type": r["Transaction_Type"],
        "player": r.get("PLAYER_SLUG"),
        "player_id": r.get("PLAYER_ID"),
        "team": r.get("TEAM_SLUG"),
        "team_id": r.get("TEAM_ID"),
        "detail": r["TRANSACTION_DESCRIPTION"],
        "group_sort": r.get("GroupSort"),
        "additional_sort": r.get("Additional_Sort"),
    } for r in rows], strict=False)
    if frame.height == 0:
        schema = {c: pl.String for c in COLUMNS}
        schema["player_id"] = pl.Float64
        schema["team_id"] = pl.Float64
        schema["additional_sort"] = pl.Float64
        return pl.DataFrame([], schema=schema)
    identity = ["txn_date", "txn_type", "player", "player_id",
                "team", "team_id", "detail"]
    return frame.unique(subset=identity, keep="first").select(COLUMNS)

def partition_by_season(frame: pl.DataFrame) -> dict:
    parts: dict = {}
    for row in frame.to_dicts():
        season = season_for_date(row["txn_date"])
        parts.setdefault(season, []).append(row)
    return {s: pl.DataFrame(r, strict=False).select(frame.columns)
            for s, r in sorted(parts.items())}

def _seeded(season: str, entity: str) -> bool:
    try:
        return bool(store.last_fetch(MOVEMENT_TABLE, season, entity))
    except Exception:
        return False

def seed_all(fetch_fn=fetch_transactions) -> dict:
    frame = map_transactions(fetch_fn())
    if frame.height == 0:
        return {}
    result = {}
    parts = partition_by_season(frame)
    live = max(parts) if parts else None
    for season, part in parts.items():
        entity = f"season:{season}"
        if season != live and _seeded(season, entity):
            result[season] = 0
            continue
        result[season] = store.write_unit(
            MOVEMENT_TABLE, part, season, MOVEMENT_SOURCE, entity,
            "_season = ? AND _entity = ?", [season, entity])
    return result

def main_movement(argv=None, fetch_fn=None) -> int:
    ap = argparse.ArgumentParser(description="Seed silver_transactions from the NBA movement feed.")
    ap.parse_args(argv)
    try:
        result = seed_all(fetch_fn or fetch_transactions)
    except Exception as exc:
        print(f"abort: transactions seed failed ({exc})")
        return 1
    total = sum(result.values())
    for season, n in result.items():
        print(f"{season}: {n} rows saved")
    print(f"silver_transactions: {total} rows saved across {len(result)} seasons")
    return 0

def main(argv=None, fetch_fn=None) -> int:
    tokens = list(argv) if argv is not None else list(sys.argv[1:])
    if tokens and not tokens[0].startswith("-"):
        tokens = tokens[1:]
    return main_movement(tokens, fetch_fn)

if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
