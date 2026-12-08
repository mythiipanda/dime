import os
import difflib as _dl
from pathlib import Path
from typing import Any

from langchain_core.tools import tool

from ...contracts import (
    canonical_team_abbr, contract_details, dead_money_row_predicate, is_dead_money_row, normalize_name, 
    normalized_row_kind, resolve_salary_column, row_kind_column, salary_records,
)
from .._core import coerce_team_id, team_error_message, warehouse_identity_meta
from ..competitive import _resolve_team_abbr
from ._helpers import _owned_connection, _pkg, _warehouse_tables, declare_money
from .cap_lines import resolve_cap_lines
from .roster_population import roster_population_status
from .cba_two_way import (
    _case_insensitive_value, _salary_column_season, merge_dead_rows, payroll_evidence_season, 
    salary_row_cap_status, two_way_state_for_record, two_way_states_for_records,
)

from ..cap_rules import (
    CAP, allowed_incoming as _allowed_incoming, apron_state as _apron_state, 
    hard_cap_consequences as _hard_cap_consequences, matching_election as _matching_election, 
    operative_match_rule as _operative_match_rule, outgoing_needed as _seasoned_outgoing_needed, 
    payroll_proxy_meta as _payroll_proxy_meta, used_expanded_matching as _used_expanded_matching,
)


_CAP_ROW_UNITS = {
    "payroll": "usd_dollars",
    "cap_room": "usd_dollars",
    "room_under_apron1": "usd_dollars",
    "room_under_apron2": "usd_dollars",
}


def _team_salary_lookup(con, name: str) -> str | None:
    pkg = _pkg()
    if not (pkg.season_static(pkg.last_completed_season())
            and "silver_salaries" in _warehouse_tables(con)):
        return None
    try:
        scols = {r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()}
        kind_column = row_kind_column(scols)
        order = (" ORDER BY CASE WHEN " + dead_money_row_predicate(kind_column) + " THEN 1 ELSE 0 END"
                 if kind_column else "")
        row = con.execute(
            "SELECT TEAM FROM silver_salaries "
            "WHERE LOWER(PLAYER_NAME) = LOWER(?)" + order + " LIMIT 1", [name]).fetchone()
    except Exception:
        return None
    return str(row[0]) if row and row[0] else None


def _team_leaders_lookup(con, name: str, tables: set[str]) -> str | None:
    if not name or "silver_leaders_pts" not in tables:
        return None
    try:
        row = con.execute(
            "SELECT TEAM FROM silver_leaders_pts "
            "WHERE _season = ? AND LOWER(PLAYER) = LOWER(?) LIMIT 1",
            [_pkg().last_completed_season(), name]).fetchone()
    except Exception:
        return None
    return str(row[0]) if row and row[0] else None


def _player_id_lookup(con, name: str, tables: set[str]) -> object:
    if not name or "silver_leaders_pts" not in tables:
        return None
    try:
        found = con.execute(
            "SELECT PLAYER_ID FROM silver_leaders_pts "
            "WHERE LOWER(PLAYER) = LOWER(?) LIMIT 1", [name]).fetchone()
    except Exception:
        return None
    return int(found[0]) if found and found[0] is not None else None


def _gamelog_team_lookup(con, pid: object, tables: set[str]) -> str | None:
    if pid is None or "silver_player_gamelogs" not in tables:
        return None
    for where, params in (
            ("Player_ID = ? AND _season = ?", [pid, _pkg().last_completed_season()]),
            ("Player_ID = ?", [pid])):
        try:
            row = con.execute(
                f"SELECT MATCHUP FROM silver_player_gamelogs "
                f"WHERE {where} LIMIT 1", params).fetchone()
        except Exception:
            row = None
        if row and row[0]:
            return str(row[0]).split()[0].upper()
        if row:
            break
    return None


def _current_team_for_player(
    player_name: str, player_id: object = None, fallback: str = "",
    con: object = None,
) -> str:
    name = str(player_name or "").strip()
    try:
        with _owned_connection(con) as live:
            tables = _warehouse_tables(live)
            for found in (_team_salary_lookup(live, name),
                          _team_leaders_lookup(live, name, tables)):
                if found:
                    return found
            pid = player_id
            if pid is None:
                pid = _player_id_lookup(live, name, tables)
            abbr = _gamelog_team_lookup(live, pid, tables)
            if abbr:
                return abbr
    except Exception:
        return fallback
    return fallback


def _first_name_compatible(want: str, cand: str) -> bool:
    a = (want or "").lower().strip()
    b = (cand or "").lower().strip()
    if not a or not b:
        return False
    if a == b:
        return True
    if len(a) >= 4 and b.startswith(a):
        return True
    if len(b) >= 4 and a.startswith(b):
        return True
    return _dl.SequenceMatcher(None, a, b).ratio() >= 0.9


def _dead_money_only_keys(con: object) -> set[tuple[str, str]]:
    try:
        scols = [r[1] for r in con.execute(
            "PRAGMA table_info(silver_salaries)").fetchall()]
    except Exception:
        return set()
    kind_column = row_kind_column(scols)
    if not scols or not kind_column:
        return set()
    rows = [dict(zip(scols, values)) for values in
            con.execute("SELECT * FROM silver_salaries").fetchall()]
    if rows and "_season" in scols:
        latest = max(str(row.get("_season") or "") for row in rows)
        rows = [row for row in rows if str(row.get("_season") or "") == latest]
    live: set[tuple[str, str]] = set()
    dead: set[tuple[str, str]] = set()
    for row in rows:
        key = (normalize_name(row.get("PLAYER_NAME")),
               canonical_team_abbr(row.get("TEAM")))
        if normalized_row_kind(row.get(kind_column)) == "dead_money":
            dead.add(key)
        else:
            live.add(key)
    return dead - live


def _salary_sheet_rows(con: object, season: str | None = None) -> list | None:
    try:
        if "silver_salaries" not in _warehouse_tables(con):
            return None
        columns = {r[1] for r in con.execute('PRAGMA table_info(silver_salaries)').fetchall()}
        if season is None and '_season' in columns:
            season = con.execute('SELECT MAX(_season) FROM silver_salaries').fetchone()[0]
        records = salary_records(con, salary_season=season, include_fallback=True)
        dead_only = _dead_money_only_keys(con)
        return [(r['PLAYER_NAME'], r['salary'], r['TEAM']) for r in records
                if (normalize_name(r.get('PLAYER_NAME')),
                    canonical_team_abbr(r.get('TEAM'))) not in dead_only]
    except Exception:
        return None


def _name_match_tiers(rows: list, wl: str) -> tuple[list, list, list]:
    exact = [r for r in rows if str(r[0]).lower() == wl]
    subs = [r for r in rows if wl in str(r[0]).lower() and r not in exact]
    lows = [str(r[0]).lower() for r in rows]
    try:
        fuzzy = [r for m in _dl.get_close_matches(wl, lows, n=3, cutoff=0.8)
                 for r in rows
                 if str(r[0]).lower() == m and r not in exact and r not in subs]
    except Exception:
        fuzzy = []
    return exact, subs, fuzzy


def _stale_candidate_team(cand: tuple, con: object) -> str:
    cname, cteam = str(cand[0]), str(cand[2] or "")
    try:
        return _current_team_for_player(cname, None, cteam, con)
    except Exception:
        return cteam


def _resolve_stale_trade_player(want: str, team: str,
                                con: object = None) -> tuple[str, int | None] | None:
    target = canonical_team_abbr(team)
    w = str(want or "").strip()
    if not w or not target:
        return None
    try:
        with _owned_connection(con) as live:
            rows = _salary_sheet_rows(live)
            if rows is None:
                return None
            wl = w.lower()
            exact, subs, fuzzy = _name_match_tiers(rows, wl)
            wl_first = wl.split()[0] if wl.split() else ""
            strict = len(exact) + len(subs)
            for i, cand in enumerate(exact + subs + fuzzy):
                cname = str(cand[0])
                if i >= strict:
                    c_first = cname.lower().split()[0] if cname.split() else ""
                    if not _first_name_compatible(wl_first, c_first):
                        continue
                if canonical_team_abbr(_stale_candidate_team(cand, live)) == target:
                    return cname, int(cand[1]) if cand[1] is not None else None
    except Exception:
        return None
    return None


def _first_token(text: str) -> str:
    parts = str(text or "").lower().split()
    return parts[0] if parts else ""


def _locate_player_team(name: str, con: object, season: str | None = None) -> tuple[str, str, int] | None:
    w = str(name or "").strip().lower()
    if not w:
        return None
    rows = _salary_sheet_rows(con, season)
    if rows is None:
        return None
    exact, subs, loose = _name_match_tiers(rows, w)
    fuzzy = [r for r in loose
             if _first_name_compatible(_first_token(w), _first_token(str(r[0])))]
    ordered = exact + subs + fuzzy
    if not ordered:
        return None
    cand = ordered[0]
    if cand[1] is None:
        return None
    cname, csal, cteam = str(cand[0]), int(cand[1]), str(cand[2] or "")
    cur = _stale_candidate_team(cand, con)
    return cname, canonical_team_abbr(cur or cteam), csal


def _norm_trade_teams(team_a: str, team_b: str) -> tuple[str, str] | None:
    a = canonical_team_abbr(_resolve_team_abbr(team_a) or team_a)
    b = canonical_team_abbr(_resolve_team_abbr(team_b) or team_b)
    if a and b and a == b:
        return None
    return a, b


def _auto_correct_side(unks: list[str], old_team: str, plist: str,
                       con: object, season: str | None = None,
                       include_rows: bool = False):
    located = []
    for u in unks:
        base = u.split(" (suggestions")[0].strip()
        hit = _locate_player_team(base, con, season)
        if hit is None:
            return None
        located.append((base,) + hit)
    new_teams = {t for _, _, t, _ in located}
    if len(new_teams) != 1:
        return None
    new_team = new_teams.pop()
    if canonical_team_abbr(new_team) == canonical_team_abbr(old_team):
        return None
    if include_rows:
        matched = _match_trade_players_with_rows(new_team, plist, con, season)
    else:
        matched = _match_trade_players(new_team, plist, con, season)
    salary_sheet_season = str(season or "current")
    corrections = [
        f"{cname} is on {t} per the {salary_sheet_season} salary sheet "
        f"(not {str(old_team).upper()}); computed for the corrected team"
        for base, cname, t, _s in located
    ]
    return new_team, matched, corrections


class SalaryColumnError(RuntimeError):
    def __init__(self, reason: str, detail: str) -> None:
        self.reason = reason
        super().__init__(detail)


def _resolve_salary_column(scols: set[str], season: str | None) -> str:
    return resolve_salary_column(scols, season)


def _salary_column_or_raise(scols: list[str], season: str | None) -> str:
    scol = _resolve_salary_column(set(scols), season)
    if scol:
        return scol
    raise SalaryColumnError(
        "salary_column_unmatched",
        f"silver_salaries has no salary column for season {season or 'unknown'}")


def _season_team_lookup_index(con: object, season: str,
                              tables: set[str]) -> list[dict]:
    lookups = (
        ("silver_leaders_pts", "PLAYER", "TEAM", "PLAYER_ID"),
        ("silver_player_season", "PLAYER", "TEAM", "PLAYER_ID"),
        ("silver_hist_player_seasons", "player_name", "team_abbreviation", "player_id"),
    )
    indexed = []
    for table, name_col, team_col, id_col in lookups:
        if table not in tables:
            continue
        try:
            rows = con.execute(
                f"SELECT {team_col}, {id_col}, {name_col} FROM {table} WHERE _season = ? "
                f"AND upper({team_col}) <> 'TOT'",
                [season]).fetchall()
        except Exception:
            rows = []
        by_id: dict[int, str] = {}
        by_name: dict[str, str] = {}
        for team, player_id, player in rows:
            abbr = canonical_team_abbr(team)
            if not abbr:
                continue
            try:
                pid = int(player_id) if player_id is not None else None
            except (TypeError, ValueError):
                pid = None
            if pid is not None and pid not in by_id:
                by_id[pid] = abbr
            name_key = str(player or "").lower()
            if name_key and name_key not in by_name:
                by_name[name_key] = abbr
        indexed.append({"ids": by_id, "names": by_name})
    return indexed


def _season_team_from_index(index: list[dict], name: str,
                            player_id: object) -> str | None:
    try:
        pid = int(player_id) if player_id is not None else None
    except (TypeError, ValueError):
        pid = None
    name_key = str(name or "").lower()
    for source in index:
        hit = source["ids"].get(pid) if pid is not None else None
        if hit:
            return hit
        hit = source["names"].get(name_key)
        if hit:
            return hit
    return None


def _season_record_team(row: dict, con: object, season: str | None,
                        tables: set[str], cache: dict[str, str],
                        lookup_index: list[dict] | None = None) -> str:
    name = str(row.get('PLAYER_NAME') or '')
    if not season:
        return str(row.get('TEAM') or '')
    key = name.lower()
    if key not in cache:
        if lookup_index is None:
            team = _season_player_team(con, name, season, tables,
                                       row.get('PLAYER_ID'))
        else:
            team = _season_team_from_index(lookup_index, name,
                                           row.get('PLAYER_ID'))
        cache[key] = team or str(row.get('TEAM') or '')
    return cache[key]


def _known_salary_span(row: dict) -> tuple[str, str] | None:
    labels = []
    for key, value in row.items():
        label = _salary_column_season(str(key))
        if label and value is not None:
            labels.append(label)
    if not labels:
        return None
    return min(labels), max(labels)


def _int_identity(value: object) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _truthy_flag(value: object) -> bool:
    if isinstance(value, (int, float)):
        return bool(value)
    return str(value or "").strip().lower() in {"true", "1", "yes"}


def _table_rows(con: object, table: str, season: str | None) -> list[dict]:
    try:
        columns = [r[1] for r in con.execute(f"PRAGMA table_info({table})").fetchall()]
        if "_season" in columns and season:
            cur = con.execute(f"SELECT * FROM {table} WHERE _season = ?", [season])
        else:
            cur = con.execute(f"SELECT * FROM {table}")
        return [dict(zip(columns, values, strict=False)) for values in cur.fetchall()]
    except Exception:
        return []


def _empty_contract_coverage() -> dict[str, set]:
    return {"names": set(), "ids": set()}


def _add_contract_identity(coverage: dict[str, set], row: dict) -> None:
    team = canonical_team_abbr(_case_insensitive_value(row, "team"))
    raw_name = (_case_insensitive_value(row, "player_name")
                or _case_insensitive_value(row, "player"))
    name = normalize_name(raw_name)
    if team and name:
        coverage["names"].add((team, name))
    player_id = _case_insensitive_value(row, "player_id")
    if player_id is None:
        player_id = _case_insensitive_value(row, "source_player_id")
    player_id = _int_identity(player_id)
    if team and player_id is not None:
        coverage["ids"].add((team, player_id))


def _target_contract_coverage(con: object, tables: set[str],
                              target_season: str | None) -> dict[str, set]:
    coverage = _empty_contract_coverage()
    if not target_season:
        return coverage
    if "silver_contracts" in tables:
        for row in _table_rows(con, "silver_contracts", target_season):
            if _truthy_flag(_case_insensitive_value(row, "terminated")):
                continue
            _add_contract_identity(coverage, row)
    if "silver_cap_players" in tables:
        for row in _table_rows(con, "silver_cap_players", target_season):
            contract_type = str(_case_insensitive_value(row, "contract_type") or "").strip().lower()
            if contract_type and contract_type != "nan":
                _add_contract_identity(coverage, row)
    return coverage


def _coverage_match(row: dict, coverage: dict[str, set] | None) -> bool:
    if not coverage:
        return False
    team = canonical_team_abbr(row.get("TEAM"))
    player_id = _int_identity(row.get("PLAYER_ID"))
    if player_id is not None and (team, player_id) in coverage["ids"]:
        return True
    name = normalize_name(row.get("PLAYER_NAME"))
    return bool(team and name and (team, name) in coverage["names"])


def _target_option_evidence(row: dict, target_season: str | None) -> bool:
    if not target_season:
        return False
    value = row.get("OPTION_" + target_season.replace("-", "_"))
    return (value is not None
            and str(value).strip().lower() not in {"", "none", "nan"})


def _row_target_contract_evidence(row: dict, target_season: str | None,
                                  coverage: dict[str, set] | None) -> bool:
    if not target_season:
        return False
    if _target_option_evidence(row, target_season):
        return True
    if (str(row.get("_season") or "") == target_season
            and row.get("SALARY") is not None):
        return True
    return _coverage_match(row, coverage)


def _null_salary_amount_unknown(row: dict, salary_column: str,
                                evidence_season: str | None = None,
                                contract_coverage: dict[str, set] | None = None) -> bool:
    if row.get("salary") is not None:
        return False
    label = _salary_column_season(salary_column)
    if label is None and str(salary_column) == "SALARY":
        label = str(evidence_season or row.get("_season") or "")
    span = _known_salary_span(row)
    if label and span is not None:
        return (span[0] <= label <= span[1]
                or _row_target_contract_evidence(row, label, contract_coverage))
    if str(salary_column) == "SALARY":
        return True
    if label is None:
        return True
    row_season = str(row.get("_season") or "")
    if row_season == label:
        return True
    return not row_season


def _known_amount_sum(values) -> int:
    return sum(value for value in values if value is not None)


def _explicit_dead_rows_from(records: list[dict], scols: list[str], scol: str,
                             team_code: str, evidence_season: str | None,
                             contract_coverage: dict[str, set] | None = None) -> list[dict]:
    if not row_kind_column(scols):
        return []
    dead = []
    for row in records:
        if not is_dead_money_row(row):
            continue
        if canonical_team_abbr(row.get("TEAM")) != team_code:
            continue
        value = row.get(scol)
        row["salary"] = value
        if value is None and not _null_salary_amount_unknown(
                row, scol, evidence_season, contract_coverage):
            continue
        item = {"player": str(row.get("PLAYER_NAME") or ""),
                "salary": value,
                "team": canonical_team_abbr(row.get("TEAM"))}
        if row.get("PLAYER_ID") is not None:
            item["_player_id"] = row.get("PLAYER_ID")
        if item["salary"] is None:
            item["amount_unknown"] = True
        dead.append(item)
    return dead


_SILVER_PAYROLL_CACHE: dict[tuple, dict[str, tuple]] = {}


def _warehouse_freshness_key(con: object) -> tuple | None:
    try:
        from ...store.schema import _connection_db_path
        path = _connection_db_path(con)
        if path is not None:
            stat = Path(path).stat()
            return (str(path), stat.st_mtime_ns, stat.st_size)
    except Exception:
        pass
    return None


def _silver_salary_payroll_all(con: object, season: str | None,
                               tables: set[str]) -> dict[str, tuple | None]:
    scols = [r[1] for r in con.execute("PRAGMA table_info(silver_salaries)").fetchall()]
    scol = _salary_column_or_raise(scols, season)
    freshness = _warehouse_freshness_key(con)
    key = (freshness, scol, str(season)) if freshness is not None else None
    cached = _SILVER_PAYROLL_CACHE.get(key) if key is not None else None
    if cached is not None:
        return cached
    from ...persist_cache import code_salt, disk_read, disk_write, warehouse_freshness
    strict_freshness = warehouse_freshness(con)
    disk_path = None
    disk_value = None
    if key is not None and strict_freshness is not None:
        disk_key = key + (code_salt(__file__), code_salt(os.path.join(os.path.dirname(__file__), "cba_two_way.py")))
        disk_value, disk_path = disk_read("payroll", disk_key)
        if disk_value is not None:
            _SILVER_PAYROLL_CACHE[key] = disk_value
            return disk_value
    cur = con.execute("SELECT * FROM silver_salaries")
    names = [d[0] for d in cur.description]
    records = [dict(zip(names, row)) for row in cur.fetchall()]
    if records and "_season" in names:
        latest = max(str(row.get("_season") or "") for row in records)
        records = [row for row in records
                   if str(row.get("_season") or "") == latest]
    for row in records:
        row["TEAM"] = canonical_team_abbr(row.get("TEAM"))
        row["salary"] = row.get(scol)
    evidence_season = payroll_evidence_season(records, scol, season)
    contract_coverage = _target_contract_coverage(con, tables, evidence_season)
    states_by_player = two_way_states_for_records(con, evidence_season, tables, records)
    lookup_index = (_season_team_lookup_index(con, season, tables)
                    if season else None)
    team_cache: dict[str, str] = {}
    per_team_rows: dict[str, list] = {}
    per_team_players: dict[str, list[dict]] = {}
    per_team_inferred: dict[str, list[dict]] = {}
    for row in records:
        name = str(row.get('PLAYER_NAME') or '')
        row_team = row["TEAM"]
        state = two_way_state_for_record(states_by_player, name, row.get('PLAYER_ID'))
        status = salary_row_cap_status(row, state, row_team, evidence_season)
        entry = status.get("dead_entry")
        if entry is not None:
            per_team_inferred.setdefault(
                canonical_team_abbr(entry.get("team") or row_team), []).append(entry)
        if not status["counts_as_standard"]:
            continue
        record_team = _season_record_team(row, con, season, tables, team_cache,
                                          lookup_index)
        salary = row.get('salary')
        if salary is None and not _null_salary_amount_unknown(
                row, scol, evidence_season, contract_coverage):
            continue
        bucket = canonical_team_abbr(record_team)
        per_team_rows.setdefault(bucket, []).append((row['PLAYER_NAME'], salary))
        item = {"player": row['PLAYER_NAME'], "salary": salary,
                "team": record_team, **contract_details(row)}
        if salary is None:
            item["amount_unknown"] = True
        per_team_players.setdefault(bucket, []).append(item)
    teams = sorted({row["TEAM"] for row in records})
    explicit_by_team: dict[str, list[dict]] = {}
    if row_kind_column(scols):
        for team_code in teams:
            explicit_by_team[team_code] = _explicit_dead_rows_from(
                records, scols, scol, team_code, evidence_season, contract_coverage)
    result: dict[str, tuple | None] = {}
    for team_code in teams:
        rows = per_team_rows.get(team_code, [])
        players = per_team_players.get(team_code, [])
        inferred = per_team_inferred.get(team_code, [])
        explicit = explicit_by_team.get(team_code, [])
        dead = merge_dead_rows(explicit, inferred, team_code)
        dead_total = _known_amount_sum(row["salary"] for row in dead)
        result[team_code] = (_known_amount_sum(row[1] for row in rows) + dead_total,
                             players, dead)
    if key is not None:
        if len(_SILVER_PAYROLL_CACHE) > 8:
            _SILVER_PAYROLL_CACHE.clear()
        _SILVER_PAYROLL_CACHE[key] = result
        disk_write(disk_path, result)
    return result


def _silver_salary_payroll(con: object, team_code: str, season: str | None,
                           tables: set[str]) -> tuple[int, list[dict], list[dict]] | None:
    return _silver_salary_payroll_all(con, season, tables).get(team_code)


def _payroll(team: str, con: object = None,
             season: str | None = None) -> tuple[int, list[dict], list[dict]]:
    own = con is None
    if own:
        con = _pkg().store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        team_code = canonical_team_abbr(team)
        if "silver_salaries" in tables:
            result = _silver_salary_payroll(con, team_code, season, tables)
            if result is not None:
                return result
        if "silver_cap_players" in tables:
            cap_rows = con.execute(
                "SELECT player, salary, team FROM silver_cap_players").fetchall()
            live_team = {}
            if "silver_salaries" in tables:
                try:
                    live_team = {
                        str(r[0]).lower(): canonical_team_abbr(r[1])
                        for r in con.execute(
                            "SELECT PLAYER_NAME, TEAM FROM silver_salaries").fetchall()
                        if r and r[0] and r[1]
                    }
                except Exception:
                    live_team = {}
            rows = [(r[0], r[1]) for r in cap_rows
                    if (live_team.get(str(r[0]).lower())
                        or canonical_team_abbr(r[2])) == team_code]
        else:
            rows = []
    finally:
        if own:
            con.close()
    players = []
    for r in rows:
        item = {"player": r[0], "salary": r[1], **contract_details(None)}
        if r[1] is None:
            item["amount_unknown"] = True
        players.append(item)
    return _known_amount_sum(r[1] for r in rows), players, []


def _outgoing_needed(incoming: int, over_apron1: bool,
                     cap_room: int = 0, *, season: str = "2026-27",
                     lines: dict[str, Any] | None = None,
                     apron_match_percent: int = 100) -> int:
    return _seasoned_outgoing_needed(
        incoming, over_apron1, cap_room, season=season, lines=lines,
        apron_match_percent=apron_match_percent)


def _season_player_team(con: object, name: str, season: str,
                        tables: set[str] | None = None,
                        player_id: object = None) -> str | None:
    if tables is None:
        tables = _warehouse_tables(con)
    lookups = (
        ("silver_leaders_pts", "PLAYER", "TEAM", "PLAYER_ID"),
        ("silver_player_season", "PLAYER", "TEAM", "PLAYER_ID"),
        ("silver_hist_player_seasons", "player_name", "team_abbreviation", "player_id"),
    )
    for table, name_col, team_col, id_col in lookups:
        if table not in tables:
            continue
        row = None
        if player_id is not None:
            try:
                row = con.execute(
                    f"SELECT {team_col} FROM {table} WHERE _season = ? "
                    f"AND {id_col} = ? AND upper({team_col}) <> 'TOT' LIMIT 1",
                    [season, player_id]).fetchone()
            except Exception:
                row = None
        if row is None:
            try:
                row = con.execute(
                    f"SELECT {team_col} FROM {table} WHERE _season = ? "
                    f"AND lower({name_col}) = lower(?) "
                    f"AND upper({team_col}) <> 'TOT' LIMIT 1",
                    [season, name]).fetchone()
            except Exception:
                row = None
        if row and row[0]:
            return canonical_team_abbr(row[0])
    return None


def _salary_vintage(con: object = None) -> tuple[str, int, str | None]:
    own = con is None
    if own:
        con = _pkg().store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        if "silver_salaries" not in tables:
            return "", 0, None
        row = con.execute(
            "SELECT _season, COUNT(*), MAX(_fetched_at) FROM silver_salaries "
            "GROUP BY _season ORDER BY _season DESC NULLS LAST, "
            "COUNT(*) DESC LIMIT 1"
        ).fetchone()
        if not row:
            return "", 0, None
        return str(row[0] or ""), int(row[1] or 0), row[2]
    except Exception:
        return "", 0, None
    finally:
        if own:
            con.close()


def _payroll_source(con: object = None) -> str:
    own = con is None
    if own:
        con = _pkg().store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        if "silver_salaries" in tables:
            season, n, fetched = _salary_vintage(con)
            if n > 300 and season:
                date = f", fetched {str(fetched)[:10]}" if fetched else ""
                return (f"basketball-reference contracts "
                        f"({season} salaries{date}; "
                        f"some players missing or estimated)")
    finally:
        if own:
            con.close()
    return "orojas119/nba-salary-cap (estimated)"


def _salary_date(con: object = None) -> str | None:
    own = con is None
    if own:
        con = _pkg().store.connect(read_only=True)
    try:
        tables = _warehouse_tables(con)
        for table in ("silver_salaries", "silver_cap_players"):
            if table not in tables:
                continue
            cols = [r[1] for r in con.execute(f"PRAGMA table_info({table})").fetchall()]
            if "_fetched_at" not in cols:
                continue
            row = con.execute(f"SELECT MAX(_fetched_at) FROM {table}").fetchone()
            if row and row[0]:
                return str(row[0])
    except Exception:
        return None
    finally:
        if own:
            con.close()
    return None


def _sum_semantics(unknown_count: int) -> str:
    return "known_amounts_partial_sum" if unknown_count else "exact"


def _amount_unknown_count(rows: list[dict]) -> int:
    return sum(1 for row in rows if row.get("amount_unknown"))


def _payroll_amount_status(players: list[dict], dead: list[dict]) -> dict[str, Any]:
    roster_unknown = _amount_unknown_count(players)
    dead_unknown = _amount_unknown_count(dead)
    unknown = roster_unknown + dead_unknown
    return {"amount_unknown": bool(unknown),
            "unknown_amount_count": unknown,
            "roster_unknown_amount_count": roster_unknown,
            "dead_unknown_amount_count": dead_unknown,
            "payroll_semantics": _sum_semantics(unknown),
            "roster_payroll_semantics": _sum_semantics(roster_unknown),
            "dead_money_semantics": _sum_semantics(dead_unknown)}


def _room_amount_fields(key: str, upper_bound: int, partial: bool) -> dict[str, Any]:
    if not partial:
        return {key: upper_bound}
    return {key: None, key + "_upper_bound": upper_bound}


def _threshold_state(total: int, line: int, partial: bool) -> bool | None:
    if total > line:
        return True
    if partial:
        return None
    return False


@tool(description='Payroll plus apron room for one abbreviation, on the salary-ledger basis. Exact cap/tax/apron lines are resolved for the evaluation season; missing coverage is reported as unavailable rather than substituted. Any all-30-teams sweep or league-wide analysis is ONE sql_exec over the warehouse table the ask names (or silver_cap_room for committed-salary audits), never per-team calls of this tool. Never answer a league-wide payroll-tier, committed-salary, over-tax or over-apron audit from this tool: those audits are ONE sql_exec over silver_cap_room unless the ask names a specific table — a named table is authoritative (COMMITTED_SALARY plus the projected cap/tax/apron lines per team), and the payroll basis here differs, so per-team fanout totals produce wrong tier counts — not a data gap. Team-level only, no player salaries: an individual player salary lives in silver_salaries (PLAYER_NAME, TEAM, SALARY for the row-season cap hit; SALARY_YYYY_YY only for that exact contract year), and trade legality or matching-band math for a named swap goes to get_trade_check, which already returns both sides salaries, the ceiling and the verdict.')
def get_cap_ledger(team: str = "") -> dict[str, Any]:
    if not team:
        return {"tool": "get_cap_ledger", "ok": False, "error": "team needed"}
    from nba_api.stats.static import teams as _teams
    try:
        team_id = coerce_team_id(team)
        team = next(
            item["abbreviation"] for item in _teams.get_teams()
            if item["id"] == team_id)
    except (ValueError, StopIteration):
        return {"tool": "get_cap_ledger", "ok": False,
                "error": team_error_message(team)}
    con = _pkg().store.connect(read_only=True)
    try:
        try:
            total, players, dead = _payroll(team, con)
        except SalaryColumnError as exc:
            return {"tool": "get_cap_ledger", "ok": False,
                    "reason": exc.reason, "error": str(exc)}
        source = _payroll_source(con)
        salary_date = _salary_date(con)
        season, _, _ = _salary_vintage(con)
        season = season or _pkg().current_season() or _pkg().resolve_season(None)
        cap_resolution = resolve_cap_lines(con, season)
        population = roster_population_status(con, team, len(players))
    finally:
        con.close()
    if not cap_resolution["ok"]:
        return {"tool": "get_cap_ledger", "ok": False,
                "reason": "cap_lines_unavailable",
                "error": cap_resolution["error"]}
    lines = cap_resolution["lines"]
    dead_total = _known_amount_sum(d["salary"] for d in dead)
    amount_status = _payroll_amount_status(players, dead)
    partial = bool(amount_status["amount_unknown"])
    row = {"team": team.upper(), "payroll": total,
           "roster_payroll": total - dead_total,
           "dead_money": dead_total,
           "dead_money_detail": sorted(dead, key=lambda d: d["salary"] or 0, reverse=True),
           "players": sorted(players, key=lambda p: p["salary"] or 0,
                             reverse=True),
           **amount_status,
           **population,
           **_room_amount_fields("room_under_apron1", lines["apron1"] - total, partial),
           **_room_amount_fields("room_under_apron2", lines["apron2"] - total, partial),
           "over_tax": _threshold_state(total, lines["tax"], partial),
           "over_apron1": _threshold_state(total, lines["apron1"], partial),
           "over_apron2": _threshold_state(total, lines["apron2"], partial)}
    result = {"tool": "get_cap_ledger", "ok": True,
            "rows": row,
            "units": _CAP_ROW_UNITS,
            "meta": {"source": source, "season": season,
                     **warehouse_identity_meta(),
                     "salary_date": salary_date,
                     "cap_lines_source": cap_resolution["source"],
                     "cap_lines_projected": cap_resolution["projected"],
                     **_payroll_proxy_meta(),
                     **{k: v for k, v in lines.items()}}}
    declare_money(result, ["room_under_apron1_upper_bound", "room_under_apron2_upper_bound"])
    return declare_money(result, ["payroll", "room_under_apron1", "room_under_apron2", "salary", "remaining_guaranteed"])


@tool(description='League-wide payroll, tax position, and apron room for all 30 teams, ranked by payroll, on the salary-ledger basis. Exact cap/tax/apron lines are resolved for the requested season; missing coverage is reported as unavailable rather than substituted. For committed-salary audits or over-the-line scans against the projected cap/tax/apron lines, use silver_cap_room via sql_exec instead — its COMMITTED_SALARY basis differs from this payroll total. Requested-season payroll must use salary coverage for that exact season; when coverage is absent, report that season unavailable or surface salary_column_unmatched instead of substituting another year. Team-level only, no player salaries: an individual player salary lives in silver_salaries, and trade legality or matching-band math goes to get_trade_check.')
def get_cap_table(season: str | None = None) -> dict[str, Any]:
    from nba_api.stats.static import teams as _teams
    con = _pkg().store.connect(read_only=True)
    try:
        rows = []
        missing = []
        season_used, _, _ = _salary_vintage(con)
        season_used = (str(season or "").strip() or season_used
                       or _pkg().current_season() or _pkg().resolve_season(None))
        cap_resolution = resolve_cap_lines(con, season_used)
        if not cap_resolution["ok"]:
            return {"tool": "get_cap_table", "ok": False,
                    "reason": "cap_lines_unavailable",
                    "error": cap_resolution["error"]}
        lines = cap_resolution["lines"]
        for item in _teams.get_teams():
            abbr = str(item["abbreviation"]).upper()
            try:
                total, _players, dead = _payroll(abbr, con, season)
            except SalaryColumnError as exc:
                return {"tool": "get_cap_table", "ok": False,
                        "reason": exc.reason, "error": str(exc)}
            except Exception as exc:
                missing.append({"team": abbr, "error": str(exc)[:200]})
                continue
            dead_total = _known_amount_sum(d["salary"] for d in dead)
            amount_status = _payroll_amount_status(_players, dead)
            partial = bool(amount_status["amount_unknown"])
            rows.append({"team": abbr, "payroll": total,
                         "roster_payroll": total - dead_total,
                         "dead_money": dead_total,
                         **amount_status,
                         **_room_amount_fields("cap_room", lines["cap"] - total, partial),
                         **_room_amount_fields("room_under_apron1", lines["apron1"] - total, partial),
                         **_room_amount_fields("room_under_apron2", lines["apron2"] - total, partial),
                         "over_tax": _threshold_state(total, lines["tax"], partial),
                         "over_apron1": _threshold_state(total, lines["apron1"], partial),
                         "over_apron2": _threshold_state(total, lines["apron2"], partial)})
        source = _payroll_source(con)
        salary_date = _salary_date(con)
    finally:
        con.close()
    rows.sort(key=lambda r: r["payroll"], reverse=True)
    res = {"tool": "get_cap_table", "ok": True,
           "rows": rows,
           "units": _CAP_ROW_UNITS,
           "meta": {"source": source, "season": season_used,
                    **warehouse_identity_meta(),
                    "salary_date": salary_date,
                    "cap_lines_source": cap_resolution["source"],
                    "cap_lines_projected": cap_resolution["projected"],
                    **_payroll_proxy_meta(),
                    **{k: v for k, v in lines.items()}}}
    if missing:
        res["meta"]["missing_teams"] = missing
    declare_money(res, ["cap_room_upper_bound", "room_under_apron1_upper_bound", "room_under_apron2_upper_bound"])
    return declare_money(res, ["payroll", "cap_room", "room_under_apron1", "room_under_apron2"])


class _RosterIndex:

    __slots__ = ("roster", "lows", "by_low", "disp")

    def __init__(self, roster: list[dict]) -> None:
        self.roster = roster
        self.lows = [p["player"].lower() for p in roster]
        self.by_low = {p["player"].lower(): p for p in roster}
        self.disp = {p["player"].lower(): p["player"] for p in roster}

    def close_hit(self, w: str) -> dict | None:
        hit = next((p for p in self.roster if w in p["player"].lower()), None)
        if hit is not None:
            return hit
        fb = _dl.get_close_matches(w, self.lows, n=1, cutoff=0.8)
        if fb and _first_name_compatible(_first_token(w), _first_token(fb[0])):
            return self.by_low[fb[0]]
        return None

    def suggestions(self, w: str) -> list[str]:
        return [self.disp[s]
                for s in _dl.get_close_matches(w, self.lows, n=2, cutoff=0.6)
                if _first_name_compatible(_first_token(w), _first_token(s))]


def _match_trade_player(orig: str, team: str, index: _RosterIndex,
                        con: object) -> tuple[str, int | None] | None:
    hit = index.close_hit(orig.lower())
    if hit:
        return hit["player"], hit["salary"]
    return _resolve_stale_trade_player(orig, team, con)


def _unknown_trade_name(orig: str, index: _RosterIndex) -> str:
    sug = index.suggestions(orig.lower())
    return f"{orig} (suggestions: {', '.join(sug)})" if sug else orig


def _two_way_trade_rows(team: str, con: object, season: str | None,
                        tables: set[str]) -> list[dict[str, Any]]:
    team_code = canonical_team_abbr(team)
    found: dict[str, dict[str, Any]] = {}
    dead_keys = _dead_money_only_keys(con)
    if "silver_salaries" in tables:
        try:
            scols = [r[1] for r in con.execute(
                "PRAGMA table_info(silver_salaries)").fetchall()]
        except Exception:
            scols = []
        scol = resolve_salary_column(set(scols), season)
        kind_column = row_kind_column(scols)
        if scols and kind_column:
            rows = [dict(zip(scols, values)) for values in
                    con.execute("SELECT * FROM silver_salaries").fetchall()]
            if rows and "_season" in scols:
                latest = max(str(row.get("_season") or "") for row in rows)
                rows = [row for row in rows
                        if str(row.get("_season") or "") == latest]
            for row in rows:
                row_team = canonical_team_abbr(row.get("TEAM"))
                kind = normalized_row_kind(row.get(kind_column))
                name_key = normalize_name(row.get("PLAYER_NAME"))
                if kind != "two_way" or row_team != team_code:
                    continue
                name = str(row.get("PLAYER_NAME") or "")
                if name:
                    found[name_key] = {"player": name,
                                       "salary": row.get(scol) if scol else None}
    if "silver_contracts" in tables:
        try:
            ccols = [r[1] for r in con.execute(
                "PRAGMA table_info(silver_contracts)").fetchall()]
        except Exception:
            ccols = []
        if ccols and "TWO_WAY" in ccols and "SALARY" in ccols:
            filters = []
            params = []
            if season and "_season" in ccols:
                filters.append("_season = ?")
                params = [season]
            where = " WHERE " + " AND ".join(filters) if filters else ""
            rows = [dict(zip(ccols, values)) for values in
                    con.execute(f"SELECT * FROM silver_contracts{where}",
                                params).fetchall()]
            for row in rows:
                if not row.get("TWO_WAY"):
                    continue
                row_team = canonical_team_abbr(row.get("TEAM"))
                if row_team != team_code:
                    continue
                name = str(row.get("PLAYER_NAME") or "")
                if not name:
                    continue
                name_key = normalize_name(name)
                if (name_key, row_team) in dead_keys:
                    continue
                existing = found.get(name_key)
                if existing is not None:
                    if existing["salary"] is None and row.get("SALARY") is not None:
                        existing["salary"] = row.get("SALARY")
                    continue
                found[name_key] = {"player": name, "salary": row.get("SALARY")}
    return sorted(found.values(), key=lambda r: str(r["player"]))


def _match_trade_player_rows(team: str, names: str,
                             con: object = None,
                             season: str | None = None
                             ) -> tuple[list[dict[str, Any]], list[str]]:
    with _owned_connection(con) as live:
        _, roster, _dead = _payroll(team, live, season)
        roster = list(roster)
        covered = {normalize_name(p.get("player")) for p in roster}
        for extra in _two_way_trade_rows(team, live, season,
                                         _warehouse_tables(live)):
            if normalize_name(extra["player"]) not in covered:
                roster.append(extra)
                covered.add(normalize_name(extra["player"]))
        index = _RosterIndex(roster)
        matched: list[dict[str, Any]] = []
        unknown: list[str] = []
        for orig in [n.strip() for n in names.split(",") if n.strip()]:
            found = _match_trade_player(orig, team, index, live)
            if found and found[1] is not None:
                matched.append({"player": found[0], "salary": found[1]})
            elif found:
                unknown.append(f"{found[0]} (salary amount unknown; trade math unevaluable)")
            else:
                unknown.append(_unknown_trade_name(orig, index))
    return matched, unknown


def _match_trade_players_with_rows(team: str, names: str,
                                   con: object = None,
                                   season: str | None = None
                                   ) -> tuple[int, list[str], list[str], list[dict[str, Any]]]:
    rows, unknown = _match_trade_player_rows(team, names, con, season)
    matched = [row["player"] for row in rows]
    total = sum(int(row["salary"] or 0) for row in rows)
    return total, matched, unknown, rows


def _match_trade_players(team: str, names: str,
                         con: object = None,
                         season: str | None = None) -> tuple[int, list[str], list[str]]:
    total, matched, unknown, _rows = _match_trade_players_with_rows(team, names, con, season)
    return total, matched, unknown


def _unknown_player_hints(unknown: list[str], con: object = None) -> list[str]:
    hints: list[str] = []
    own = con is None
    try:
        con2 = _pkg().store.connect(read_only=True) if own else con
        try:
            for u in unknown:
                if "salary amount unknown" in u:
                    continue
                base = u.split(" (suggestions")[0].strip()
                bits = [b for b in base.split() if len(b) > 1]
                like = "%" + "%".join(bits[:2]) + "%" if bits else base
                try:
                    scols2 = {r[1] for r in con2.execute("PRAGMA table_info(silver_salaries)").fetchall()}
                except Exception:
                    scols2 = set()
                kind_column2 = row_kind_column(scols2)
                order2 = (" ORDER BY CASE WHEN " + dead_money_row_predicate(kind_column2) + " THEN 1 ELSE 0 END"
                          if kind_column2 else "")
                hit = con2.execute(
                    """SELECT TEAM, PLAYER_NAME FROM silver_salaries
                    WHERE PLAYER_NAME LIKE ?""" + order2 + " LIMIT 1",
                    [like],
                ).fetchone()
                if hit:
                    try:
                        cur = _current_team_for_player(
                            str(hit[1]), None, str(hit[0]), con2)
                    except Exception:
                        cur = hit[0]
                    hints.append(f"{base} is on {cur} per salary data")
        finally:
            if own:
                con2.close()
    except Exception:
        pass
    return hints
