import argparse
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_four_factors"
WEEK_SECONDS = 7 * 24 * 3600
DAY_SECONDS = 24 * 3600


def parse_four_factor_frame(frame, season: str, fetched_at: str, entity: str):
    if frame is None or frame.height == 0:
        return None
    rows = frame.iter_rows(named=True)
    offense, defense = [], []
    minutes_on = 0
    minutes_off = 0
    side_key = None
    cols = set(frame.columns)
    if {"offense_results", "defense_results"} <= cols:
        row = next(frame.iter_rows(named=True), None)
        if row is None:
            return None
        offense = list(row.get("offense_results") or [])
        defense = list(row.get("defense_results") or [])
        minutes_on = int(row.get("minutes_on") or 0)
        minutes_off = int(row.get("minutes_off") or 0)
        if not offense and not defense:
            return None
        return (offense, defense, minutes_on, minutes_off, "pbpstats", season,
                fetched_at, entity)
    for key in ("side", "Side", "type", "Type"):
        if key in cols:
            side_key = key
            break
    stat_key = next((k for k in ("stat", "Stat", "name") if k in cols), None)
    if stat_key is None:
        return None
    on_key = next((k for k in cols if k.lower() == "on"), None)
    off_key = next((k for k in cols if k.lower() == "off"), None)
    for row in rows:
        stat = str(row.get(stat_key) or "")
        if not stat:
            continue
        low = stat.lower()
        if "min" in low or "poss" in low:
            try:
                minutes_on = int(float(row.get(on_key) or 0)) if on_key else minutes_on
                minutes_off = int(float(row.get(off_key) or 0)) if off_key else minutes_off
            except (TypeError, ValueError):
                pass
            continue
        def _f(v):
            try:
                return float(v)
            except (TypeError, ValueError):
                return 0.0
        entry = {"On": _f(row.get(on_key)), "Off": _f(row.get(off_key)), "stat": stat}
        side = str(row.get(side_key) or "").lower() if side_key else ""
        if "def" in side:
            defense.append(entry)
        elif "off" in side or "offense" in side:
            offense.append(entry)
        elif stat in ("DReb%", "DRB%"):
            defense.append(entry)
        else:
            offense.append(entry)
    if not offense and not defense:
        return None
    return (offense, defense, minutes_on, minutes_off, "pbpstats", season,
            fetched_at, entity)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", default="2026-27")
    ap.add_argument("--warehouse", default=os.environ.get("DIME_WAREHOUSE") or str(Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--sleep", type=float, default=0.25)
    args = ap.parse_args(argv)

    from shared.sources.pbpstats import afour_factors, make_client
    from shared.sources.wallclock import fetch_wallclock
    import asyncio

    con = duckdb.connect(args.warehouse)
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if TABLE not in tables:
        print(f"{TABLE} missing from warehouse"); return 1
    pairs = con.execute(
        "SELECT DISTINCT PLAYER_ID, TEAM_ID FROM silver_boxscores"
        " WHERE _season = ? AND PLAYER_ID IS NOT NULL ORDER BY 1",
        [args.season]).fetchall()
    pair_source = "silver_boxscores"
    if not pairs:
        pairs = con.execute(
            "SELECT DISTINCT ps.PLAYER_ID, m.TEAM_ID FROM silver_player_season ps"
            " JOIN (SELECT DISTINCT teamTricode, TEAM_ID FROM silver_boxscores"
            "       WHERE teamTricode IS NOT NULL) m ON ps.TEAM = m.teamTricode"
            " WHERE ps._season = ? AND ps.PLAYER_ID IS NOT NULL ORDER BY 1",
            [args.season]).fetchall()
        pair_source = "silver_player_season fallback"
    have = set()
    try:
        rows = con.execute(
            "SELECT DISTINCT _entity, CAST(_fetched_at AS TIMESTAMP) FROM silver_four_factors WHERE _season = ?",
            [args.season]).fetchall()
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        for entity, ts in rows:
            if args.force or ts is None or (now - ts).total_seconds() > WEEK_SECONDS:
                continue
            have.add(entity)
    except Exception as exc:
        print(f"freshness scan failed for {TABLE}; fetching all pairs: {exc}")
    if "fetch_log" in tables:
        neg = con.execute(
            "SELECT entity, MAX(TRY_CAST(fetched_at AS TIMESTAMP)),"
            " ARG_MAX(\"rows\", TRY_CAST(fetched_at AS TIMESTAMP)) FROM fetch_log"
            " WHERE dataset = ? AND season = ? GROUP BY entity",
            [TABLE, args.season]).fetchall()
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        for entity, ts, last_rows in neg:
            window = DAY_SECONDS if last_rows is not None and last_rows < 0 else WEEK_SECONDS
            if args.force or ts is None or (now - ts).total_seconds() > window:
                continue
            have.add(entity)
    todo = [(int(p), int(t)) for p, t in pairs if f"player:{int(p)}" not in have]
    if args.limit:
        todo = todo[:args.limit]
    print(f"{len(pairs)} player-team pairs ({pair_source}), {len(have)} fresh this week, fetching {len(todo)}")
    if args.dry_run:
        for p, t in todo[:5]:
            print(f"  would fetch player:{p} team:{t}")
        if len(todo) > 5:
            print(f"  ... and {len(todo) - 5} more")

    fetched_at = datetime.now(timezone.utc).isoformat()
    ins, fail = 0, 0

    async def afetch(pair, client):
        pid, tid = pair
        if args.sleep:
            await asyncio.sleep(args.sleep)
        try:
            frame = await afour_factors(client, pid, tid, args.season)
        except Exception:
            return pid, -1, None
        if frame is None or frame.height == 0:
            return pid, 0, None
        parsed = parse_four_factor_frame(frame, args.season, fetched_at, f"player:{pid}")
        if parsed is None:
            return pid, -1, None
        return pid, 1, parsed

    if not args.dry_run:
        done = 0
        results = fetch_wallclock(todo, afetch, max(1, args.workers), client_factory=make_client)
        for pair, out, err in results:
                pid, status, parsed = out if out is not None else (pair[0], -1, None)
                done += 1
                if parsed is None:
                    fail += 1
                else:
                    con.execute("DELETE FROM silver_four_factors WHERE _season = ? AND _entity = ?",
                                [args.season, f"player:{pid}"])
                    con.execute("INSERT INTO silver_four_factors VALUES (?,?,?,?,?,?,?,?)",
                                list(parsed))
                    ins += 1
                if "fetch_log" in tables:
                    con.execute("INSERT INTO fetch_log VALUES (?,?,?,?,?,?)",
                                [TABLE, args.season, f"player:{pid}", "pbpstats",
                                 fetched_at, status])
                if done % 50 == 0:
                    print(f"  {done}/{len(todo)} fetched, {ins} written, {fail} empty/failed")
        con.execute("CHECKPOINT")
        print(f"done: {ins} players written, {fail} empty/failed — applied + checkpointed")
    else:
        print("dry-run rolled back (writes happen without --dry-run)")
    con.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
