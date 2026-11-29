import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

_BACKEND = str(Path(__file__).resolve().parent.parent)
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from scripts.replay_trade_oracle import (  # noqa: E402
    SIGNED_RE, TEAM_ABBR, build_roster_intervals, league_start_year, load,
    norm_name, payroll_as_of, player_season_salary, season_label,
)

SIGNING_DETAIL_RE = re.compile(
    r"^(?P<team>.+?) (?P<resigned>re-)?signed (?:guard|forward|center|forward-center|guard-forward|center-forward|forward-guard|center-guard|guard-center) "
    r"(?P<player>.+?) to a(?:n)? (?P<kind>.+?)\.?$")

SKIP_KINDS = ("rookie scale", "two-way", "exhibit", "extension", "10-day",
              "rest-of-season", "contractconversion", "qualifying offer")


def load_signings(con):
    rows = con.execute(
        "SELECT txn_date, player, player_id, team, detail FROM silver_transactions "
        "WHERE txn_type = 'Signing' ORDER BY txn_date").fetchall()
    out = []
    for date, slug, pid, team_slug, detail in rows:
        m = SIGNING_DETAIL_RE.match(detail or "")
        if not m:
            continue
        kind = (m.group("kind") or "").lower()
        if any(skip in kind for skip in SKIP_KINDS):
            continue
        team = TEAM_ABBR.get(m.group("team").lower())
        if not team:
            continue
        out.append({"date": date, "slug": slug, "pid": int(pid) if pid else None,
                    "team": team, "team_slug": team_slug, "detail": detail,
                    "resigned": bool(m.group("resigned")), "kind": kind})
    return out


def contract_years(contracts, start_year, pid, team, slug, limit=6):
    years = 0
    for offset in range(limit):
        salary, gap = player_season_salary(contracts, start_year + offset, pid, team, slug)
        if salary is None or gap == "team_mismatch":
            break
        years += 1
    return max(years, 1)


def prior_team_and_salary(contracts, start_year, pid, slug):
    rows = []
    for key, prows in contracts.get(start_year - 1, {}).items():
        for r in prows:
            if pid is not None and key == pid:
                rows.append(r)
    if not rows and slug:
        want = norm_name(slug)
        for key, prows in contracts.get(start_year - 1, {}).items():
            for r in prows:
                if norm_name(r["name"]) == want:
                    rows.append(r)
    if not rows:
        return None, None
    pick = rows[0]
    return pick["team"], pick["salary"]


def earliest_contract_year(contracts, pid, slug):
    best = None
    want = norm_name(slug) if slug else None
    for sy, per in contracts.items():
        for key, prows in per.items():
            for r in prows:
                if (pid is not None and key == pid) or (want and norm_name(r["name"]) == want):
                    if best is None or sy < best:
                        best = sy
    return best


def replay_signings(seasons=None, json_out=False):
    from shared.tools.league._helpers import _pkg
    from shared.tools.signing_rules import validate_signing
    con = _pkg().store.connect(read_only=True)
    contracts, cap_lines, trades, movements = load(con)
    signings = load_signings(con)
    roster_cache = {}
    results = []
    for ev in signings:
        start_year = league_start_year(ev["date"])
        if start_year < 2022:
            continue
        label = season_label(start_year)
        if seasons and label not in seasons:
            continue
        lines = cap_lines.get(start_year)
        if lines is None or lines.get("apron1") is None:
            continue
        if start_year not in roster_cache:
            roster_cache[start_year] = build_roster_intervals(contracts, movements, start_year)
        roster = roster_cache[start_year]
        team = ev["team"]
        record = {"date": ev["date"], "season": label, "team": team,
                  "player": ev["slug"], "detail": ev["detail"], "kind": ev["kind"],
                  "data_gaps": [], "violations": [], "validated": []}
        amount, gap = player_season_salary(contracts, start_year, ev["pid"], team, ev["slug"])
        if amount is None or amount <= 0:
            record["data_gaps"].append(f"salary:{gap or 'zero_amount'}")
            results.append(record)
            continue
        if gap:
            record["data_gaps"].append(f"salary:{gap}")
        years = contract_years(contracts, start_year, ev["pid"], team, ev["slug"])
        pteam, psalary = prior_team_and_salary(contracts, start_year, ev["pid"], ev["slug"])
        if ev["resigned"]:
            pteam = pteam or team
        first_year = earliest_contract_year(contracts, ev["pid"], ev["slug"])
        yos = None
        if first_year is not None and first_year <= start_year:
            yos = start_year - first_year
        payroll = payroll_as_of(roster, team, ev["date"], defaultdict(dict))
        move = {"mechanism": "auto", "amount": amount, "years": years}
        if yos is not None:
            move["years_of_service"] = yos
        if pteam:
            move["prior_team"] = pteam
        if psalary:
            move["prior_salary"] = psalary
        if ev["resigned"]:
            move["free_agent_status"] = "qualifying_veteran"
        record["inference"] = {"amount": amount, "years": years, "prior_team": pteam,
                               "prior_salary": psalary, "yos": yos, "payroll_before": payroll}
        legal = []
        unknowns = []
        failures = {}
        for mech in ("minimum", "cap_room", "room_exception", "tmle", "ntmle", "bae",
                     "bird", "early_bird", "non_bird"):
            mode = "below_cap" if mech in ("cap_room", "room_exception") else "over_cap"
            trial = dict(move)
            trial["mechanism"] = mech
            out = validate_signing(trial, team=team, payroll_before=payroll,
                                   lines=dict(lines), season=label,
                                   exception_state={"operating_mode": mode})
            cands = out.get("candidates") or {}
            cand = cands.get(mech) if isinstance(cands, dict) else None
            if out.get("legal") or (cand and cand.get("legal")):
                legal.append(mech)
                continue
            evaln = out.get("evaluation") or cand or {}
            if evaln.get("unknown") or out.get("outcome") == "unknown":
                unknowns.append(mech)
            reason = (evaln.get("reason") or out.get("outcome") or "")[:160]
            failures[mech] = reason
        if legal:
            record["validated"] = legal
        elif unknowns and not failures:
            record["violations"].append({"rule": "unverifiable",
                                         "detail": f"evidence incomplete for {unknowns[:3]}"})
        else:
            record["violations"].append({"rule": "no_legal_mechanism",
                                         "detail": json.dumps(failures)[:300],
                                         "unknowns": unknowns})
        results.append(record)
    if json_out:
        print(json.dumps(results, indent=1))
        return results
    total = len(results)
    with_violations = [r for r in results if r["violations"]]
    clean = sum(1 for r in results if r["validated"])
    gaps = sum(1 for r in results if r["data_gaps"] and not r["validated"] and not r["violations"])
    print(f"replayed {total} signings; {clean} validated clean, "
          f"{len(with_violations)} carry violations, {gaps} skipped for data gaps")
    by_rule = defaultdict(int)
    for r in with_violations:
        for v in r["violations"]:
            by_rule[v["rule"]] += 1
    print("violation classes:", dict(by_rule))
    for r in with_violations[:15]:
        print(f"\n{r['date']} {r['season']} {r['team']} {r['player']} amount {r['inference']['amount']:,} "
              f"years {r['inference']['years']} prior {r['inference']['prior_team']}/{r['inference']['prior_salary']} "
              f"yos {r['inference']['yos']} payroll {r['inference']['payroll_before']:,}")
        for v in r["violations"]:
            print(f"  {v['rule']}: {v['detail'][:160]}")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--season", action="append")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    replay_signings(seasons=args.season, json_out=args.json)
