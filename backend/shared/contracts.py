import re
import unicodedata
from functools import lru_cache

import polars as pl


@lru_cache(maxsize=32768)
def _normalize_name_cached(text: str) -> str:
    decomposed = ''.join(c for c in unicodedata.normalize('NFKD', text)
                         if not unicodedata.combining(c)).lower()
    words = re.sub(r'[^a-z0-9\s]', '', decomposed).split()
    while words and words[-1] in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}:
        words.pop()
    return ''.join(words)


def normalize_name(value: object) -> str:
    return _normalize_name_cached(str(value or ''))


_TEAM_ABBR_CANONICAL = {'WSH': 'WAS', 'BRK': 'BKN', 'CHO': 'CHA', 'PHO': 'PHX'}


def canonical_team_abbr(value: object) -> str:
    code = str(value or '').strip().upper()
    return _TEAM_ABBR_CANONICAL.get(code, code)


def player_name_key_sql(column: str) -> str:
    ws = r"\s\p{Z}"
    cleaned = (f"regexp_replace(strip_accents(lower({column})), "
               f"'[^a-z0-9{ws}]', '', 'g')")
    trimmed = (f"regexp_replace({cleaned}, "
               f"'^[{ws}]+|[{ws}]+$', '', 'g')")
    suffixless = (f"regexp_replace({trimmed}, "
                  f"'(?:^|[{ws}]+)(?:iii|ii|iv|jr|sr|v)"
                  f"(?:[{ws}]+(?:iii|ii|iv|jr|sr|v))*$', '', 'g')")
    return f"regexp_replace({suffixless}, '[{ws}]+', '', 'g')"


def resolve_salary_column(columns: set[str], season: str | None) -> str:
    if season:
        column = 'SALARY_' + season.replace('-', '_')
        return column if column in columns else ''
    if 'SALARY' in columns:
        return 'SALARY'
    salary_columns = {c for c in columns if re.fullmatch(r'SALARY_\d{4}_\d{2}', c)}
    if len(salary_columns) == 1:
        return next(iter(salary_columns))
    return ''


def row_kind_column(columns) -> str | None:
    for column in columns:
        if str(column).lower() == 'row_kind':
            return str(column)
    return None


def row_kind_declared(columns) -> bool:
    return row_kind_column(columns) is not None


def normalized_row_kind(value: object) -> str:
    return str(value or 'roster').strip().lower().replace('-', '_')


def is_dead_money_row(row: dict) -> bool:
    for key, value in row.items():
        if str(key).lower() == 'row_kind':
            return normalized_row_kind(value) == 'dead_money'
    return False


def _quoted_identifier(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def dead_money_row_predicate(column: str) -> str:
    ws = r"\s\p{Z}\x0B\x85\x1C-\x1F"
    trimmed = (f"regexp_replace(COALESCE({_quoted_identifier(column)}, 'roster'), "
               f"'^[{ws}]+|[{ws}]+$', '', 'g')")
    normalized = f"LOWER(REPLACE({trimmed}, '-', '_'))"
    return f"{normalized} = 'dead_money'"


def roster_row_predicate(column: str) -> str:
    return f"NOT ({dead_money_row_predicate(column)})"


_SALARY_COL_RE = re.compile(r'SALARY_\d{4}_\d{2}')
_SHAPE_CACHE: dict = {}


def _row_shape(keys) -> tuple:
    shape = tuple(keys)
    hit = _SHAPE_CACHE.get(shape)
    if hit is not None:
        return hit
    cols = tuple(sorted(c for c in shape if _SALARY_COL_RE.fullmatch(c)))
    if len(_SHAPE_CACHE) > 256:
        _SHAPE_CACHE.clear()
    _SHAPE_CACHE[shape] = cols
    return cols


def contract_details(row: dict | None) -> dict:
    row = row or {}
    current = str(row.get('_season') or '')
    columns = _row_shape(row.keys())
    salaries = {c[7:].replace('_', '-'): row[c] for c in columns
                if row[c] is not None and c[7:].replace('_', '-') >= current}
    available = 'SALARY' in row and len(columns) > 1 and bool(salaries)
    options = {season: row.get('OPTION_' + season.replace('-', '_'))
               for season in (c[7:].replace('_', '-') for c in columns)
               if season >= current and row.get('OPTION_' + season.replace('-', '_'))}
    return {
        'player_id': row.get('PLAYER_ID'),
        'bref_slug': row.get('BREF_SLUG'),
        'remaining_guaranteed': row.get('GUARANTEED'),
        'contract_schedule_available': available,
        'years_remaining': sum(v > 0 for v in salaries.values()) if available else None,
        'salary_by_season': salaries if available else None,
        'future_salaries': {k: v for k, v in salaries.items() if k > current} if available else None,
        'option_years': options if available else None,
        'years_remaining_basis': 'listed salary seasons including options; not guaranteed term' if available else None,
    }


def salary_records(con, season: str | None = None, salary_season: str | None = None,
                   include_fallback: bool = False) -> list[dict]:
    from .tools.league._helpers import _warehouse_tables
    tables = _warehouse_tables(con)
    order = ['silver_salaries', 'silver_cap_players', 'silver_contracts']
    want = season or salary_season
    if want and 'silver_contracts' in tables:
        contract_cols = [r[1] for r in con.execute('PRAGMA table_info(silver_contracts)').fetchall()]
        exact = ('_season' in contract_cols and con.execute(
            'SELECT 1 FROM silver_contracts WHERE _season = ? LIMIT 1', [want]).fetchone())
        latest_sheet = None
        if 'silver_salaries' in tables:
            salary_cols = [r[1] for r in con.execute('PRAGMA table_info(silver_salaries)').fetchall()]
            if '_season' in salary_cols:
                latest_sheet = con.execute('SELECT MAX(_season) FROM silver_salaries').fetchone()[0]
        if exact and (latest_sheet is None or str(want) < str(latest_sheet)):
            order = ['silver_contracts', 'silver_salaries', 'silver_cap_players']
    records = []
    for table in order:
        if table not in tables:
            continue
        columns = [r[1] for r in con.execute(f'PRAGMA table_info({table})').fetchall()]
        salary = (resolve_salary_column(set(columns), salary_season or season)
                  if table == 'silver_salaries' else ('salary' if table == 'silver_cap_players' else 'SALARY'))
        if not salary:
            continue
        filters = []
        params = []
        season_filter = season or (salary_season if table == 'silver_contracts' else None)
        if season_filter and '_season' in columns:
            filters.append('_season = ?')
            params = [season_filter]
        kind_column = row_kind_column(columns) if table == 'silver_salaries' else None
        if kind_column:
            filters.append(roster_row_predicate(kind_column))
        where = ' WHERE ' + ' AND '.join(filters) if filters else ''
        rows = [dict(zip(columns, values)) for values in con.execute(f'SELECT * FROM {table}{where}', params).fetchall()]
        if rows and not season and '_season' in columns:
            latest = max(str(r.get('_season') or '') for r in rows)
            rows = [r for r in rows if str(r.get('_season') or '') == latest]
        if rows:
            for row in rows:
                row['PLAYER_NAME'] = row.get('PLAYER_NAME', row.get('player'))
                row['TEAM'] = canonical_team_abbr(row.get('TEAM', row.get('team')))
                row['salary'] = row.get(salary)
            if not records:
                records = rows
            else:
                for row in rows:
                    primary = match_record(records, row['PLAYER_NAME'], row.get('PLAYER_ID'), row['TEAM'], salary=row.get('salary'))
                    if primary is None:
                        records.append(row)
                    else:
                        if primary['salary'] is None:
                            primary['salary'] = row['salary']
                        if primary.get('PLAYER_ID') is None and row.get('PLAYER_ID') is not None:
                            primary['PLAYER_ID'] = row['PLAYER_ID']
            if not include_fallback:
                return records
    return records


def name_tokens(value: object) -> set[str]:
    text = ''.join(c for c in unicodedata.normalize('NFKD', str(value or ''))
                   if not unicodedata.combining(c)).lower()
    return {t for t in re.findall(r'[a-z]+', text) if len(t) >= 4}


def match_record(records: list[dict], name: str, player_id=None, team: str = '', salary=None) -> dict | None:
    team_code = canonical_team_abbr(team)
    if player_id is not None:
        hits = [r for r in records if r.get('PLAYER_ID') == player_id]
        if len(hits) == 1:
            return hits[0]
        if hits:
            team_hits = [r for r in hits if canonical_team_abbr(r.get('TEAM')) == team_code]
            if len(team_hits) == 1:
                return team_hits[0]
    hits = [r for r in records if normalize_name(r.get('PLAYER_NAME', r.get('PLAYER'))) == normalize_name(name)
            and (player_id is None or r.get('PLAYER_ID') is None or r['PLAYER_ID'] == player_id)]
    if len(hits) == 1:
        return hits[0]
    hits = [r for r in hits if canonical_team_abbr(r.get('TEAM')) == team_code]
    if len(hits) == 1:
        return hits[0]
    if salary and team_code:
        want = name_tokens(name)
        hits = [r for r in records
                if r.get('salary') and float(r['salary']) == float(salary)
                and canonical_team_abbr(r.get('TEAM')) == team_code
                and name_tokens(r.get('PLAYER_NAME', r.get('PLAYER'))) & want]
        if len(hits) == 1:
            return hits[0]
    return None


class RecordMatcher:
    def __init__(self, records: list[dict]):
        self.records = records
        self._by_pid: dict = {}
        self._by_name: dict = {}
        for r in records:
            pid = r.get('PLAYER_ID')
            if pid is not None:
                self._by_pid.setdefault(pid, []).append(r)
            self._by_name.setdefault(
                normalize_name(r.get('PLAYER_NAME', r.get('PLAYER'))), []).append(r)

    def match(self, name: str, player_id=None, team: str = '', salary=None) -> dict | None:
        team_code = canonical_team_abbr(team)
        if player_id is not None:
            hits = list(self._by_pid.get(player_id, []))
            if len(hits) == 1:
                return hits[0]
            if hits:
                team_hits = [r for r in hits if canonical_team_abbr(r.get('TEAM')) == team_code]
                if len(team_hits) == 1:
                    return team_hits[0]
        key = normalize_name(name)
        hits = [r for r in self._by_name.get(key, [])
                if player_id is None or r.get('PLAYER_ID') is None or r['PLAYER_ID'] == player_id]
        if len(hits) == 1:
            return hits[0]
        hits = [r for r in hits if canonical_team_abbr(r.get('TEAM')) == team_code]
        if len(hits) == 1:
            return hits[0]
        if salary and team_code:
            want = name_tokens(name)
            hits = [r for r in self.records
                    if r.get('salary') and float(r['salary']) == float(salary)
                    and canonical_team_abbr(r.get('TEAM')) == team_code
                    and name_tokens(r.get('PLAYER_NAME', r.get('PLAYER'))) & want]
            if len(hits) == 1:
                return hits[0]
        return None


def warehouse_player_ids(con) -> list[dict]:
    records = []
    from .tools.league._helpers import _warehouse_tables
    tables = _warehouse_tables(con)
    for table in ('silver_leaders_pts', 'silver_advanced', 'silver_player_season'):
        if table not in tables:
            continue
        columns = {r[1] for r in con.execute(f'PRAGMA table_info({table})').fetchall()}
        name = next((c for c in ('PLAYER_NAME', 'PLAYER') if c in columns), None)
        team = next((c for c in ('TEAM_ABBREVIATION', 'TEAM') if c in columns), None)
        if not name or 'PLAYER_ID' not in columns:
            continue
        team_sql = team or 'NULL'
        season_sql = '_season' if '_season' in columns else "''"
        for pid, player, abbr, season in con.execute(
                f'SELECT DISTINCT PLAYER_ID, {name}, {team_sql}, {season_sql} FROM {table} WHERE PLAYER_ID IS NOT NULL').fetchall():
            records.append({'PLAYER_ID': pid, 'PLAYER_NAME': player,
                            'TEAM': canonical_team_abbr(abbr), '_season': season or ''})
    if 'silver_boxscores' in tables:
        for pid, first, family, abbr, season in con.execute(
                "SELECT DISTINCT PLAYER_ID, firstName, familyName, teamTricode, _season "
                "FROM silver_boxscores WHERE PLAYER_ID IS NOT NULL").fetchall():
            records.append({'PLAYER_ID': pid,
                            'PLAYER_NAME': f"{first} {family}".strip(),
                            'TEAM': canonical_team_abbr(abbr), '_season': season or ''})
    if 'silver_player_gamelogs' in tables:
        for pid, season in con.execute(
                "SELECT DISTINCT Player_ID, _season FROM silver_player_gamelogs "
                "WHERE Player_ID IS NOT NULL").fetchall():
            records.append({'PLAYER_ID': pid, 'PLAYER_NAME': '',
                            'TEAM': '', '_season': season or ''})
    if 'silver_player_season' in tables:
        for pid, name, team, season in con.execute(
                "SELECT DISTINCT PLAYER_ID, PLAYER, TEAM, _season FROM silver_player_season "
                "WHERE PLAYER_ID IS NOT NULL").fetchall():
            records.append({'PLAYER_ID': pid, 'PLAYER_NAME': name or '',
                            'TEAM': canonical_team_abbr(team or ''), '_season': season or ''})
    if 'silver_hist_player_seasons' in tables:
        for pid, name, team, season in con.execute(
                "SELECT DISTINCT player_id, player_name, team_abbreviation, season "
                "FROM silver_hist_player_seasons WHERE player_id IS NOT NULL").fetchall():
            if season:
                season = f"{int(season) - 1}-{str(int(season))[-2:]}"
            records.append({'PLAYER_ID': pid, 'PLAYER_NAME': name or '',
                            'TEAM': canonical_team_abbr(team or ''), '_season': season or ''})
    return records


@lru_cache(maxsize=1)
def _static_player_index():
    from nba_api.stats.static import players as _static_players
    exact = {}
    tokens = {}
    actives = {}
    for entry in _static_players.get_players():
        full = entry['full_name']
        key = normalize_name(full)
        exact.setdefault(key, set()).add(entry['id'])
        actives[entry['id']] = bool(entry.get('is_active'))
        parts = full.lower().split()
        while len(parts) > 2 and parts[-1].rstrip('.') in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}:
            parts.pop()
        if len(parts) >= 2:
            first = ''.join(c for c in parts[0] if c.isalpha())
            last = ''.join(c for c in parts[-1] if c.isalpha())
            first = ''.join(c for c in unicodedata.normalize('NFKD', first)
                            if not unicodedata.combining(c))
            last = ''.join(c for c in unicodedata.normalize('NFKD', last)
                           if not unicodedata.combining(c))
            tokens.setdefault(last, []).append((entry['id'], first, full))
    return exact, tokens, actives


def _edit_distance_leq(a: str, b: str, limit: int) -> bool:
    if abs(len(a) - len(b)) > limit:
        return False
    row = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, row[0] = row[0], i
        best = row[0]
        for j, cb in enumerate(b, 1):
            cur = row[j]
            row[j] = min(row[j] + 1, row[j - 1] + 1, prev + (ca != cb))
            prev = cur
            best = min(best, row[j])
        if best > limit:
            return False
    return row[len(b)] <= limit


def _first_name_close(a: str, b: str) -> bool:
    return bool(a) and bool(b) and (a == b or _edit_distance_leq(a, b, 1))


def _first_name_compatible(a: str, b: str) -> bool:
    if not a or not b:
        return False
    if a == b or _edit_distance_leq(a, b, 2):
        return True
    prefix = 0
    for ca, cb in zip(a, b):
        if ca != cb:
            break
        prefix += 1
    return prefix >= 4 or (len(a) <= 3 and a == b[:len(a)]) or (len(b) <= 3 and b == a[:len(b)])


def _fuzzy_static_candidates(name: str, tokens) -> set:
    parts = re.sub(r'[^a-z\s]', '', unicodedata.normalize(
        'NFKD', str(name or '')).lower()).split()
    parts = [p for p in parts if p not in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}]
    if len(parts) < 2:
        return set()
    first, last = parts[0], parts[-1]
    exact_last_close = set()
    exact_last_loose = set()
    for pid, cand_first, full in tokens.get(last) or []:
        if _first_name_close(first, cand_first):
            exact_last_close.add(pid)
        elif first and cand_first and first[0] == cand_first[0]:
            exact_last_loose.add(pid)
    if exact_last_close:
        return exact_last_close, set()
    if exact_last_loose:
        return set(), exact_last_loose
    close = set()
    loose = set()
    for cand_last, entries in tokens.items():
        if cand_last == last or not _edit_distance_leq(last, cand_last, 1):
            continue
        for pid, cand_first, full in entries:
            if _first_name_close(first, cand_first):
                close.add(pid)
            elif _first_name_compatible(first, cand_first):
                loose.add(pid)
    return close, loose


def live_player_supplement(timeout: int = 30) -> list[dict]:
    try:
        from nba_api.stats.endpoints import commonallplayers
        frame = commonallplayers.CommonAllPlayers(
            is_only_current_season=0, timeout=timeout).get_data_frames()[0]
        out = []
        for rec in frame.to_dict('records'):
            if str(rec.get('TO_YEAR') or '') < '2024':
                continue
            out.append({'id': int(rec['PERSON_ID']),
                        'full_name': str(rec['DISPLAY_FIRST_LAST']),
                        'team': str(rec.get('TEAM_ABBREVIATION') or '')})
        return out
    except Exception as exc:
        print(f"WARNING: live_player_supplement fetch failed ({type(exc).__name__}: {exc}) — "
              "player-ID resolution proceeds without the live supplement; recently added "
              "players may resolve as unknown rather than the seed failing", flush=True)
        return []


def resolve_player_ids(frame, con=None, extra_players=None):
    exact_index, tokens, actives = _static_player_index()
    if extra_players:
        exact_index = {k: set(v) for k, v in exact_index.items()}
        tokens = {k: list(v) for k, v in tokens.items()}
        for entry in extra_players:
            full = entry['full_name']
            key = normalize_name(full)
            exact_index.setdefault(key, set()).add(entry['id'])
            actives[entry['id']] = True
            parts = full.lower().split()
            while len(parts) > 2 and parts[-1].rstrip('.') in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}:
                parts.pop()
            if len(parts) >= 2:
                first = ''.join(c for c in unicodedata.normalize('NFKD', parts[0]) if c.isalpha() and not unicodedata.combining(c))
                last = ''.join(c for c in unicodedata.normalize('NFKD', parts[-1]) if c.isalpha() and not unicodedata.combining(c))
                if not any(pid == entry['id'] for pid, _f, _n in tokens.get(last, [])):
                    tokens.setdefault(last, []).append((entry['id'], first, full))
    warehouse_index = {}
    warehouse_rows_all = []
    if con is not None:
        for row in warehouse_player_ids(con):
            warehouse_index.setdefault(normalize_name(row['PLAYER_NAME']), []).append(row)
            warehouse_rows_all.append(row)
    evidence_tokens = {k: list(v) for k, v in tokens.items()}
    for last_key, entries in tokens.items():
        for pid, first, full in entries:
            fparts = [pp for pp in re.sub(r'[^a-z\s]', '', unicodedata.normalize(
                'NFKD', full).lower()).split() if pp not in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}]
            if len(fparts) >= 3:
                for mid in fparts[1:-1]:
                    if mid != last_key and not any(e[0] == pid for e in evidence_tokens.get(mid, [])):
                        evidence_tokens.setdefault(mid, []).append((pid, first, full))
    ids = []
    for row in frame.to_dicts():
        key = normalize_name(row['PLAYER_NAME'])
        candidates = warehouse_index.get(key, [])
        wh_unique = {r['PLAYER_ID'] for r in candidates}
        if len(wh_unique) > 1:
            team_code = canonical_team_abbr(row['TEAM'])
            latest = {pid: max(r['_season'] for r in candidates if r['PLAYER_ID'] == pid) for pid in wh_unique}
            narrowed = {r['PLAYER_ID'] for r in candidates
                        if r['_season'] == latest[r['PLAYER_ID']]
                        and canonical_team_abbr(r['TEAM']) == team_code}
            if narrowed:
                wh_unique = narrowed
        if len(wh_unique) == 1:
            ids.append(next(iter(wh_unique)))
            continue
        unique = set(exact_index.get(key) or set())
        if len(unique) > 1 and candidates:
            latest = {pid: max(r['_season'] for r in candidates if r['PLAYER_ID'] == pid) for pid in unique if any(r['PLAYER_ID'] == pid for r in candidates)}
            team_code = canonical_team_abbr(row['TEAM'])
            narrowed = {r['PLAYER_ID'] for r in candidates if r['PLAYER_ID'] in latest
                        and r['_season'] == latest[r['PLAYER_ID']]
                        and canonical_team_abbr(r['TEAM']) == team_code}
            if narrowed:
                unique = narrowed
        if not unique:
            close, loose = _fuzzy_static_candidates(row['PLAYER_NAME'], tokens)
            unique = close
            if not unique and loose and warehouse_rows_all:
                team_code = canonical_team_abbr(row['TEAM'])
                season = str(row.get('_season') or '')
                evidenced = set()
                for pid in loose:
                    rows_for = [r for r in warehouse_rows_all if r['PLAYER_ID'] == pid]
                    if season and any(canonical_team_abbr(r['TEAM']) == team_code and r['_season'] == season for r in rows_for):
                        evidenced.add(pid)
                    elif not season and any(canonical_team_abbr(r['TEAM']) == team_code for r in rows_for):
                        evidenced.add(pid)
                unique = evidenced
            if not unique and warehouse_rows_all:
                parts = re.sub(r'[^a-z\s]', '', unicodedata.normalize(
                    'NFKD', str(row['PLAYER_NAME'] or '')).lower()).split()
                parts = [pp for pp in parts if pp not in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}]
                if len(parts) >= 2:
                    last = parts[-1]
                    same_last = {pid for pid, _, _full in evidence_tokens.get(last) or []}
                    if same_last:
                        team_code = canonical_team_abbr(row['TEAM'])
                        season = str(row.get('_season') or '')
                        evidenced = set()
                        if season:
                            for pid in same_last:
                                rows_for = [r for r in warehouse_rows_all if r['PLAYER_ID'] == pid]
                                if any(canonical_team_abbr(r['TEAM']) == team_code and r['_season'] == season for r in rows_for):
                                    evidenced.add(pid)
                        if len(evidenced) == 1:
                            winner = next(iter(evidenced))
                            try:
                                start = int(str(season)[:4])
                            except (ValueError, TypeError):
                                start = 0
                            rivals = set()
                            for pid in same_last - evidenced:
                                if any(r['PLAYER_ID'] == pid
                                       and canonical_team_abbr(r['TEAM']) == team_code
                                       and r['_season'] == season
                                       for r in warehouse_rows_all):
                                    rivals.add(pid)
                            if not rivals:
                                unique = evidenced
                        elif len(same_last) == 1 and loose == same_last and season:
                            pid = next(iter(same_last))
                            try:
                                start = int(str(season)[:4])
                            except ValueError:
                                start = 0
                            if start and any(
                                    canonical_team_abbr(r['TEAM']) == team_code
                                    and r['PLAYER_ID'] == pid
                                    and r['_season'] and abs(int(str(r['_season'])[:4]) - start) <= 2
                                    for r in warehouse_rows_all):
                                unique = same_last
        if not unique and warehouse_rows_all:
            cparts = re.sub(r'[^a-z\s]', '', unicodedata.normalize(
                'NFKD', str(row['PLAYER_NAME'] or '')).lower()).split()
            cparts = [pp for pp in cparts if pp not in {'jr', 'sr', 'ii', 'iii', 'iv', 'v'}]
            if len(cparts) >= 2:
                clast = cparts[-1]
                cfirst_initial = cparts[0][0] if cparts[0] else ''
                try:
                    cstart = int(str(row.get('_season') or '')[:4])
                except (ValueError, TypeError):
                    cstart = 0
                if cstart and cfirst_initial and 0 < len(evidence_tokens.get(clast) or []) <= 4:
                    cand_ids = {pid for pid, cfirst, _f in evidence_tokens.get(clast) or []
                                if cfirst and cfirst[0] == cfirst_initial}
                    if cand_ids:
                        consistent = set()
                        for pid in cand_ids:
                            years = sorted({int(str(r['_season'])[:4])
                                            for r in warehouse_rows_all
                                            if r['PLAYER_ID'] == pid and r['_season'] and str(r['_season'])[:4].isdigit()})
                            if not years:
                                continue
                            begin, end = years[0], years[-1]
                            if end >= cstart - 1 and begin <= cstart + 1:
                                consistent.add(pid)
                        if len(consistent) == 1:
                            unique = consistent
        if len(unique) > 1:
            active = {pid for pid in unique if actives.get(pid)}
            if len(active) == 1:
                unique = active
        ids.append(next(iter(unique)) if len(unique) == 1 else None)
    return frame.with_columns(pl.Series('PLAYER_ID', ids, dtype=pl.Int64))
