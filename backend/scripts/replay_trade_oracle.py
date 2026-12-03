import argparse
import json
import re
import sys
import unicodedata
from collections import defaultdict
from difflib import SequenceMatcher
from pathlib import Path

_BACKEND = str(Path(__file__).resolve().parent.parent)
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)


from shared.contracts import normalize_name as canonical_name_key  # noqa: E402
from shared.tools.cap_rules import allowed_incoming  # noqa: E402
from shared.tools.signing_rules import minimum_salary  # noqa: E402

RECEIVED_RE = re.compile(
    r"^(?P<team>.+?) received (?:(?:guard|forward|center|forward-center|guard-forward|center-forward|forward-guard|center-guard|guard-center) )?(?P<player>.*?) from (?P<sender>.+?)\.?$")
SIGNED_RE = re.compile(r"^(?P<team>.+?) (?:re-)?signed ")
WAIVED_RE = re.compile(r"^(?P<team>.+?) waived ")

TEAM_ABBR = {
    "atlanta hawks": "ATL", "boston celtics": "BOS", "brooklyn nets": "BKN",
    "charlotte hornets": "CHA", "chicago bulls": "CHI", "cleveland cavaliers": "CLE",
    "dallas mavericks": "DAL", "denver nuggets": "DEN", "detroit pistons": "DET",
    "golden state warriors": "GSW", "houston rockets": "HOU", "indiana pacers": "IND",
    "la clippers": "LAC", "los angeles clippers": "LAC", "los angeles lakers": "LAL",
    "memphis grizzlies": "MEM", "miami heat": "MIA", "milwaukee bucks": "MIL",
    "minnesota timberwolves": "MIN", "new orleans pelicans": "NOP", "new york knicks": "NYK",
    "oklahoma city thunder": "OKC", "orlando magic": "ORL", "philadelphia 76ers": "PHI",
    "phoenix suns": "PHX", "portland trail blazers": "POR", "sacramento kings": "SAC",
    "san antonio spurs": "SAS", "toronto raptors": "TOR", "utah jazz": "UTA",
    "washington wizards": "WAS",
}
TEAM_SLUG_ABBR = {
    "hawks": "ATL", "celtics": "BOS", "nets": "BKN", "hornets": "CHA",
    "bulls": "CHI", "cavaliers": "CLE", "mavericks": "DAL", "nuggets": "DEN",
    "pistons": "DET", "warriors": "GSW", "rockets": "HOU", "pacers": "IND",
    "clippers": "LAC", "lakers": "LAL", "grizzlies": "MEM", "heat": "MIA",
    "bucks": "MIL", "timberwolves": "MIN", "pelicans": "NOP", "knicks": "NYK",
    "thunder": "OKC", "magic": "ORL", "76ers": "PHI", "suns": "PHX",
    "trail blazers": "POR", "blazers": "POR", "kings": "SAC", "spurs": "SAS",
    "raptors": "TOR", "jazz": "UTA", "wizards": "WAS",
}


def league_start_year(txn_date: str) -> int:
    year = int(txn_date[:4])
    month = int(txn_date[5:7])
    return year if month >= 7 else year - 1


def season_label(start_year: int) -> str:
    return f"{start_year}-{str(start_year + 1)[-2:]}"


def season_start_date(start_year: int) -> str:
    return f"{start_year}-07-01"


def load(con):
    contracts = defaultdict(lambda: defaultdict(list))
    for row in con.execute(
            "SELECT PLAYER_ID, PLAYER_NAME, TEAM, SALARY, SEASON_YEAR, TWO_WAY FROM silver_contracts").fetchall():
        pid, name, team, salary, sy, two_way = row
        if sy is None:
            continue
        contracts[int(sy)][int(pid) if pid is not None else None].append(
            {"name": name, "team": team, "salary": int(salary or 0),
             "two_way": bool(two_way), "pid": pid})
    cap_lines = {}
    for row in con.execute(
            "SELECT season, salary_cap, luxury_tax, apron_1, apron_2 FROM silver_cap_history").fetchall():
        end_year, cap, tax, a1, a2 = row
        if cap is None or tax is None:
            continue
        cap_lines[int(end_year) - 1] = {
            "cap": int(cap), "tax": int(tax),
            "apron1": int(a1) if a1 else None, "apron2": int(a2) if a2 else None}
    trades = defaultdict(list)
    movements = defaultdict(lambda: defaultdict(list))
    for row in con.execute(
            "SELECT group_sort, txn_date, txn_type, player, player_id, team, detail, _season "
            "FROM silver_transactions ORDER BY txn_date").fetchall():
        group, date, txn_type, slug, pid, team_slug, detail, season = row
        pid = int(pid) if pid else None
        if txn_type == "Trade":
            trades[group].append({"date": date, "slug": slug, "player_id": pid,
                                  "team_slug": team_slug, "detail": detail, "season": season})
        rec_team = None
        kind = None
        if txn_type in ("Signing", "AwardOnWaivers", "ContractConverted") and SIGNED_RE.match(detail or ""):
            rec_team = TEAM_ABBR.get((detail or "").split(" signed")[0].split(" re-signed")[0].lower())
            kind = "join"
        elif txn_type == "Waive" and WAIVED_RE.match(detail or ""):
            rec_team = TEAM_ABBR.get((detail or "").split(" waived")[0].lower())
            kind = "waive"
        if rec_team and pid:
            sy = league_start_year(date)
            movements[sy][pid].append({"date": date, "team": rec_team, "kind": kind})
    return contracts, cap_lines, trades, movements


def parse_group(rows):
    flows = defaultdict(lambda: {"in": [], "out": [], "picks_in": 0, "picks_out": 0})
    unparsed = []
    for row in rows:
        m = RECEIVED_RE.match(row["detail"].strip())
        recv_team = TEAM_ABBR.get(row["detail"].split(" received")[0].lower())
        if not m or recv_team is None:
            unparsed.append(row["detail"])
            continue
        sender = TEAM_ABBR.get(m.group("sender").lower().strip())
        if sender is None:
            unparsed.append(row["detail"])
            continue
        if not row["slug"]:
            flows[recv_team]["picks_in"] += 1
            flows[sender]["picks_out"] += 1
            continue
        flows[recv_team]["in"].append({"pid": row["player_id"], "from": sender,
                                       "date": row["date"], "slug": row["slug"]})
        flows[sender]["out"].append({"pid": row["player_id"], "to": recv_team,
                                     "date": row["date"], "slug": row["slug"]})
    return flows, unparsed


SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}


def norm_name(text):
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii")
    parts = text.lower().replace("-", " ").replace(".", "").replace("'", "").split()
    parts = [p for p in parts if p not in SUFFIXES]
    return " ".join(parts)


def close_surname(left, right):
    if SequenceMatcher(None, left, right).ratio() >= 0.86:
        return True
    return abs(len(left) - len(right)) <= 2 and left[:4] == right[:4]


def contract_rows_matching(season_contracts, predicate):
    return [row for rows in season_contracts.values() for row in rows if predicate(row)]


def exact_name_rows(season_contracts, slug, key):
    want = key(slug)
    return contract_rows_matching(season_contracts, lambda row: key(row["name"]) == want)


def strict_name_parts_match(row_parts, slug_parts):
    if len(row_parts) < 2 or len(slug_parts) < 2:
        return False
    first, last = slug_parts[0], slug_parts[-1]
    row_first, row_last = row_parts[0], row_parts[-1]
    return bool(row_first == first and (
        row_last == last or SequenceMatcher(None, row_last, last).ratio() >= 0.86))


def fuzzy_name_parts_match(row_parts, slug_parts):
    if len(row_parts) < 2 or len(slug_parts) < 2:
        return False
    first, last = slug_parts[0], slug_parts[-1]
    row_first, row_last = row_parts[0], row_parts[-1]
    initial_exact_surname = row_last == last and row_first and first and row_first[0] == first[0]
    exact_first_close_surname = row_first == first and close_surname(row_last, last)
    return bool(initial_exact_surname or exact_first_close_surname)


def player_season_salary(contracts, start_year, pid, team_abbr, slug=None,
                         allow_name_variants=False):
    rows = contracts.get(start_year, {}).get(pid) or []
    season_contracts = contracts.get(start_year, {})
    if not rows and slug:
        rows = exact_name_rows(season_contracts, slug, norm_name)
    if not rows and slug:
        parts = norm_name(slug).split()
        rows = contract_rows_matching(
            season_contracts,
            lambda row: strict_name_parts_match(norm_name(row["name"]).split(), parts))
    if not rows and slug and allow_name_variants:
        rows = exact_name_rows(season_contracts, slug, canonical_name_key)
    if not rows and slug and allow_name_variants:
        parts = norm_name(slug).split()
        rows = contract_rows_matching(
            season_contracts,
            lambda row: fuzzy_name_parts_match(norm_name(row["name"]).split(), parts))
    if not rows:
        return None, "missing_contract_row"
    exact = [r for r in rows if r["team"] == team_abbr]
    pick = exact[0] if exact else rows[0]
    return pick["salary"], ("team_mismatch" if not exact else None)


def build_roster_intervals(contracts, movements, start_year, trade_events=None):
    roster = defaultdict(dict)
    trade_events = trade_events or {}
    for pid, rows in contracts.get(start_year, {}).items():
        for r in rows:
            if r["two_way"]:
                continue
            team = r["team"]
            evts = sorted((movements.get(start_year, {}).get(pid) or []), key=lambda e: e["date"])
            joins = [e["date"] for e in evts if e["team"] == team and e["kind"] == "join"]
            tjoins = [e["date"] for e in trade_events.get(pid, []) if e["team"] == team and e["kind"] == "trade_in"]
            leaves = [e["date"] for e in evts if e["team"] == team and e["kind"] == "waive"]
            all_joins = sorted(joins + tjoins)
            join_date = all_joins[0] if all_joins else season_start_date(start_year)
            roster[team][pid] = {
                "salary": r["salary"], "join": join_date,
                "waive": leaves[0] if leaves else None,
                "name": r["name"]}
    return roster


def payroll_as_of(roster, team, date, traded_out_before):
    total = 0
    for pid, info in roster.get(team, {}).items():
        if info["join"] > date:
            continue
        if pid in traded_out_before.get(team, set()) and traded_out_before[team][pid] <= date:
            continue
        total += info["salary"]
    return total


def replay(seasons=None, json_out=False):
    from shared.tools.league._helpers import _pkg
    con = _pkg().store.connect(read_only=True)
    contracts, cap_lines, trades, movements = load(con)
    ordered = sorted(trades.items(), key=lambda kv: kv[1][0]["date"])
    trade_events = defaultdict(list)
    for group, rows in ordered:
        for team, flow in parse_group(rows)[0].items():
            for item in flow["in"]:
                if item["pid"]:
                    trade_events[item["pid"]].append(
                        {"date": rows[0]["date"], "team": team, "kind": "trade_in"})
            for item in flow["out"]:
                if item["pid"]:
                    trade_events[item["pid"]].append(
                        {"date": rows[0]["date"], "team": team, "kind": "trade_out"})

    tpe_pools = defaultdict(list)
    results = []
    roster_cache = {}
    for group, rows in ordered:
        date = rows[0]["date"]
        start_year = league_start_year(date)
        if start_year < 2022:
            continue
        lines = cap_lines.get(start_year)
        if lines is None or lines.get("apron1") is None:
            continue
        if start_year not in roster_cache:
            roster_cache[start_year] = build_roster_intervals(contracts, movements, start_year, trade_events)
        roster = roster_cache[start_year]
        flows, unparsed = parse_group(rows)
        in_window = (not seasons) or season_label(start_year) in seasons
        record = {"group": group, "date": date, "season": season_label(start_year),
                  "teams": {}, "unparsed_details": unparsed,
                  "data_gaps": [], "violations": [], "explained": []}
        traded_out_before = defaultdict(dict)
        for team, flow in sorted(flows.items()):
            in_total = 0
            out_total = 0
            gaps = []
            in_players = []
            min_exception_in = 0
            for item in flow["in"]:
                salary, issue = player_season_salary(contracts, start_year, item["pid"], item["from"], item.get("slug"),
                                 allow_name_variants=True)
                if salary is None:
                    gaps.append(f"in:{item['slug'] or item['pid']}:{issue}")
                    continue
                in_players.append({**item, "salary": salary})
                vet_min = minimum_salary(10, season_label(start_year)) or 0
                if salary <= vet_min:
                    min_exception_in += salary
                else:
                    in_total += salary
            for item in flow["out"]:
                salary, issue = player_season_salary(contracts, start_year, item["pid"], team, item.get("slug"),
                                 allow_name_variants=True)
                if salary is None:
                    gaps.append(f"out:{item['slug'] or item['pid']}:{issue}")
                else:
                    out_total += salary
                    traded_out_before[team][item["pid"]] = date
            payroll = payroll_as_of(roster, team, date, defaultdict(dict))
            post_payroll = payroll - out_total + in_total
            apron1 = lines["apron1"]
            over_apron1 = payroll >= apron1 or post_payroll >= apron1
            pct = 110 if start_year == 2023 else 100
            cap_room = max(0, lines["cap"] - payroll) if payroll < lines["cap"] else 0
            allowed, rule = allowed_incoming(
                out_total, over_apron1, cap_room,
                season=season_label(start_year), lines=None,
                apron_match_percent=pct)
            tpe_used = 0
            remaining_in = sorted((p for p in in_players if p["salary"] > (minimum_salary(10, season_label(start_year)) or 0)),
                                  key=lambda p: p["salary"])
            shortfall = in_total - allowed
            explanation = None
            if shortfall > 0:
                pool = tpe_pools.get(team) or []
                pool = [t for t in pool if t["expiry"] >= date]
                absorbable = 0
                for p in remaining_in:
                    for t in pool:
                        if p["salary"] <= t["amount"] + 100_000 and not t.get("used"):
                            absorbable += p["salary"]
                            t["used"] = True
                            tpe_used += p["salary"]
                            break
                if absorbable >= shortfall:
                    explanation = f"tpe absorption covers {absorbable:,} of {shortfall:,} shortfall"
                elif out_total == 0 and in_total <= cap_room + 250_000:
                    explanation = "cap room absorption"
                elif not flow["out"] and all(
                        (p["salary"] <= (minimum_salary(10, season_label(start_year)) or 0))
                        for p in in_players):
                    explanation = "minimum-salary exception absorption"
            violation = None
            if shortfall > 0 and not explanation and (flow["in"] or flow["out"]):
                violation = {
                    "team": team, "in_total": in_total, "out_total": out_total,
                    "allowed": allowed, "rule": rule, "over_apron1": over_apron1,
                    "payroll": payroll, "excess": shortfall,
                    "players_in": len(flow["in"]), "players_out": len(flow["out"])}
                record["violations"].append(violation)
            if explanation:
                record["explained"].append({"team": team, "how": explanation,
                                            "shortfall": shortfall})
            if out_total > 0:
                vet_min = minimum_salary(10, season_label(start_year)) or 0
                if not flow["in"]:
                    for item in flow["out"]:
                        salary, _issue = player_season_salary(contracts, start_year, item["pid"], team, item.get("slug"),
                                 allow_name_variants=True)
                        if salary and salary > vet_min:
                            expiry = f"{int(date[:4]) + 1}{date[4:]}"
                            tpe_pools[team].append({"amount": salary, "expiry": expiry,
                                                    "created": date, "player": item.get("slug")})
                elif len(flow["out"]) == 1:
                    item = flow["out"][0]
                    salary, _issue = player_season_salary(contracts, start_year, item["pid"], team, item.get("slug"),
                                 allow_name_variants=True)
                    diff = (salary or 0) - in_total
                    if salary and salary > vet_min and diff > 0:
                        expiry = f"{int(date[:4]) + 1}{date[4:]}"
                        tpe_pools[team].append({"amount": diff, "expiry": expiry,
                                                "created": date, "player": item.get("slug")})
            record["teams"][team] = {
                "in_total": in_total, "out_total": out_total, "allowed": allowed,
                "rule": rule, "payroll": payroll, "over_apron1": over_apron1,
                "players_in": len(flow["in"]), "players_out": len(flow["out"]),
                "tpe_used": tpe_used, "min_exception_in": min_exception_in}
            record["data_gaps"].extend(f"{team}:{g}" for g in gaps)
        if in_window or start_year >= 2023:
            results.append(record)
    con.close()
    if json_out:
        print(json.dumps(results, indent=1))
        return results
    scoped = [r for r in results if not seasons or r["season"] in seasons]
    total = len(scoped)
    with_violations = [r for r in scoped if r["violations"]]
    explained = sum(len(r["explained"]) for r in scoped)
    print(f"replayed {total} trade groups; {len(with_violations)} carry unexplained violations "
          f"({explained} side-legalities explained by TPE/room/minimum reconstruction)")
    for r in with_violations:
        print(f"\n{r['date']} {r['season']} {r['group']}")
        for v in r["violations"]:
            print(f"  {v['team']}: in {v['in_total']:,} out {v['out_total']:,} "
                  f"allowed {v['allowed']:,} ({v['rule']}) excess {v['excess']:,} "
                  f"payroll {v['payroll']:,} apron1+={v['over_apron1']}")
        if r["data_gaps"]:
            print(f"  gaps: {r['data_gaps'][:4]}")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--season", action="append")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    replay(seasons=args.season, json_out=args.json)
