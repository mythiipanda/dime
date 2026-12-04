import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

EX = dict(max_examples=20, deadline=None, derandomize=True)


def make_db(ddl_rows):
    db = Path(tempfile.mkdtemp(prefix="gate-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for ddl, rows in ddl_rows:
        con.execute(ddl)
        if rows:
            ncols = len(rows[0])
            ph = ",".join(["?"] * ncols)
            table = ddl.split(None, 3)[2].split("(")[0].strip().strip('"')
            con.executemany(f'INSERT INTO {table} VALUES ({ph})', rows)
    con.close()
    return db


def boxscore_rows(game_ids, players_per_game, dup_inject=None):
    rows = []
    for gid in game_ids:
        for pid in range(1, players_per_game + 1):
            rows.append((gid, pid))
    if dup_inject is not None:
        rows.append(dup_inject)
    return rows


@given(st.lists(st.tuples(st.from_regex(r"^0021[0-9]{5}$", fullmatch=True),
                          st.integers(min_value=100, max_value=9000000)),
                min_size=2, max_size=15, unique=True))
@settings(**EX)
def test_uniqueness_gate_passes_on_clean(rows):
    db = make_db([('CREATE TABLE silver_boxscores (GAME_ID VARCHAR, PLAYER_ID BIGINT)', rows)])
    problems = rw.check_uniqueness(db)
    assert not any("silver_boxscores" in p for p in problems), problems


@given(st.lists(st.tuples(st.from_regex(r"^0021[0-9]{5}$", fullmatch=True),
                          st.integers(min_value=100, max_value=9000000)),
                min_size=2, max_size=15, unique=True),
       st.integers(min_value=0, max_value=14))
@settings(**EX)
def test_uniqueness_gate_fails_on_any_injected_duplicate(rows, dup_idx):
    dup = rows[dup_idx % len(rows)]
    rows = rows + [dup]
    db = make_db([('CREATE TABLE silver_boxscores (GAME_ID VARCHAR, PLAYER_ID BIGINT)', rows)])
    problems = rw.check_uniqueness(db)
    assert any("silver_boxscores" in p and "duplicate" in p for p in problems), problems


def minutes_rows_ladder(game_id, team_id, total_minutes):
    players = 5
    total_seconds = int(round(total_minutes * 60))
    base, rem = divmod(total_seconds, players)
    rows = []
    for pid in range(1, players + 1):
        secs = base + (rem if pid == players else 0)
        mm, ss = divmod(secs, 60)
        rows.append((game_id, team_id, pid, f"{mm}:{ss:02d}"))
    return rows


@given(st.integers(min_value=0, max_value=4))
@settings(**EX)
def test_ladder_gate_passes_on_legal_totals(overtimes):
    total = 240 + 25 * overtimes
    rows = minutes_rows_ladder("0020000001", 100, total)
    db = make_db([('CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID BIGINT, PLAYER_ID BIGINT, MINUTES VARCHAR)', rows)])
    problems = rw.check_invariants(db, declared=[])
    assert not any("minutes" in p and "ladder" in p for p in problems), problems


@given(st.floats(min_value=1.6, max_value=23.4, allow_nan=False))
@settings(**EX)
def test_ladder_gate_flags_off_ladder_totals(offset):
    total = 240 + offset
    rows = minutes_rows_ladder("0020000001", 100, total)
    db = make_db([('CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID BIGINT, PLAYER_ID BIGINT, MINUTES VARCHAR)', rows)])
    problems = rw.check_invariants(db, declared=[])
    deviation = abs(offset - round(offset / 25.0) * 25.0)
    if deviation > 1.6:
        assert any("ladder" in p for p in problems), f"off-ladder total {total} not flagged: {problems}"


@given(st.integers(min_value=0, max_value=3))
@settings(**EX)
def test_ladder_gate_multi_game_mixed(overtimes):
    rows = minutes_rows_ladder("0020000001", 100, 240 + 25 * overtimes)
    rows += minutes_rows_ladder("0020000001", 200, 240 + 25 * overtimes)
    rows += minutes_rows_ladder("0020000002", 100, 240)
    rows += minutes_rows_ladder("0020000002", 200, 265)
    db = make_db([('CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID BIGINT, PLAYER_ID BIGINT, MINUTES VARCHAR)', rows)])
    problems = rw.check_invariants(db, declared=[])
    assert not any("ladder" in p for p in problems), problems
    rows = rows + [("0020000002", 200, 99, "6:00")]
    db2 = make_db([('CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID BIGINT, PLAYER_ID BIGINT, MINUTES VARCHAR)', rows)])
    problems2 = rw.check_invariants(db2, declared=[])
    assert any("ladder" in p for p in problems2), "inflated team-game not flagged"
