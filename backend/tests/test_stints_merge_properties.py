import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _make_schema(db_path):
    con = duckdb.connect(str(db_path))
    con.execute(
        "CREATE TABLE silver_stints (game_id VARCHAR, stint_number INTEGER, "
        "duration_sec DOUBLE, poss_home INTEGER)")
    con.execute(
        "CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, "
        "fetched_at VARCHAR)")
    return con


def _rows_for_games(game_id_list, stint_counts, value_seed):
    rows = []
    for gid in sorted(game_id_list):
        for sn in range(1, stint_counts[gid] + 1):
            rows.append((gid, sn, float(value_seed * 1000 + int(gid[1:]) * 10 + sn),
                         value_seed + int(gid[1:]) + sn))
    return rows


def _write_main(path, rows, log_rows):
    con = _make_schema(path)
    if rows:
        con.executemany("INSERT INTO silver_stints VALUES (?,?,?,?)", rows)
    if log_rows:
        con.executemany("INSERT INTO fetch_log VALUES (?,?,?,?)", log_rows)
    con.close()


def _write_scratch(path, rows, log_rows):
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_stints (game_id VARCHAR, stint_number INTEGER, "
        "duration_sec DOUBLE, poss_home INTEGER)")
    con.execute(
        "CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, "
        "fetched_at VARCHAR)")
    if rows:
        con.executemany("INSERT INTO silver_stints VALUES (?,?,?,?)", rows)
    if log_rows:
        con.executemany("INSERT INTO fetch_log VALUES (?,?,?,?)", log_rows)
    con.close()


def _read_all(path):
    con = duckdb.connect(str(path), read_only=True)
    stints = sorted(con.execute(
        "SELECT * FROM silver_stints ORDER BY game_id, stint_number").fetchall())
    logs = sorted(con.execute(
        "SELECT * FROM fetch_log ORDER BY dataset, season, entity").fetchall())
    con.close()
    return stints, logs


def _oracle_merge(base_rows, scratch_row_sets):
    result = {}
    for row in base_rows:
        result.setdefault(row[0], []).append(row)
    for scratch_rows in scratch_row_sets:
        scratch_games = {r[0] for r in scratch_rows}
        for gid in scratch_games:
            result.pop(gid, None)
        for row in scratch_rows:
            result.setdefault(row[0], []).append(row)
    out = []
    for gid in result:
        out.extend(sorted(result[gid], key=lambda r: r[1]))
    return sorted(out, key=lambda r: (r[0], r[1]))


_game_ids = st.integers(min_value=1, max_value=40).map(lambda n: f"g{n:03d}")
_stint_count_map = st.dictionaries(
    _game_ids, st.integers(min_value=1, max_value=4), min_size=1, max_size=8)


@st.composite
def merge_scenario(draw):
    base_games = draw(_stint_count_map)
    base_rows = _rows_for_games(list(base_games.keys()), base_games, value_seed=1)
    delta_games = draw(_stint_count_map)
    overlap = draw(st.lists(
        st.sampled_from(sorted(delta_games.keys())),
        min_size=0, max_size=min(4, len(delta_games)), unique=True))
    extra = draw(_stint_count_map)
    delta_rows = _rows_for_games(list(delta_games.keys()), delta_games, value_seed=2)
    overlap_keys = {g for g in extra.keys() if g in overlap}
    extra_rows = _rows_for_games(sorted(overlap_keys), extra, value_seed=3)
    all_delta = [r for r in delta_rows if r[0] not in overlap_keys] + extra_rows
    n_slices = draw(st.integers(min_value=1, max_value=3))
    return base_rows, all_delta, n_slices


def _partition_rows(delta_rows, n_slices):
    slices = [[] for _ in range(n_slices)]
    for row in delta_rows:
        slices[hash(row[0]) % n_slices].append(row)
    return slices


def _write_slices(tmp_path, slices):
    scratch_files = []
    for i, rows in enumerate(slices):
        sp = tmp_path / f"scratch{i}.duckdb"
        games_in_slice = sorted({r[0] for r in rows})
        log = [("silver_stints", "2024-25", g, "t1") for g in games_in_slice]
        _write_scratch(sp, rows, log)
        scratch_files.append(sp)
    return scratch_files


@given(scenario=merge_scenario())
@settings(max_examples=25, deadline=None)
def test_merge_matches_sequential_oracle(scenario):
    base_rows, delta_rows, n_slices = scenario
    with tempfile.TemporaryDirectory() as td:
        tmp_path = Path(td)
        main = tmp_path / "main.duckdb"
        base_log = [("silver_stints", "2024-25", f"g{n:03d}", "t0") for n in range(1, 5)]
        _write_main(main, base_rows, base_log)
        slices = _partition_rows(delta_rows, n_slices)
        scratch_files = _write_slices(tmp_path, slices)
        rw._merge_stints_scratch(main, scratch_files)
        stints, _ = _read_all(main)
        assert stints == [tuple(r) for r in _oracle_merge(base_rows, slices)]


@given(scenario=merge_scenario())
@settings(max_examples=20, deadline=None)
def test_disjoint_partition_order_invariant(scenario):
    base_rows, delta_rows, n_slices = scenario
    with tempfile.TemporaryDirectory() as td:
        tmp_path = Path(td)
        by_game = {}
        for row in delta_rows:
            by_game.setdefault(row[0], []).append(row)
        games = sorted(by_game.keys())
        assignment = {gid: idx % n_slices for idx, gid in enumerate(games)}
        results = []
        for tag, ordering in (("fwd", list(range(n_slices))),
                              ("rev", list(reversed(range(n_slices))))):
            main = tmp_path / f"main-{tag}.duckdb"
            _write_main(main, list(base_rows), [])
            scratch_files = []
            for i in ordering:
                rows = [r for gid in games if assignment[gid] == i
                        for r in by_game[gid]]
                sp = tmp_path / f"scratch-{tag}-{i}.duckdb"
                _write_scratch(sp, rows, [])
                scratch_files.append(sp)
            rw._merge_stints_scratch(main, scratch_files)
            results.append(_read_all(main)[0])
        assert results[0] == results[1]


@given(scenario=merge_scenario())
@settings(max_examples=20, deadline=None)
def test_remerge_idempotent(scenario):
    base_rows, delta_rows, n_slices = scenario
    with tempfile.TemporaryDirectory() as td:
        tmp_path = Path(td)
        main = tmp_path / "main.duckdb"
        _write_main(main, list(base_rows), [])
        sp = tmp_path / "scratch.duckdb"
        _write_scratch(sp, list(delta_rows), [])
        rw._merge_stints_scratch(main, [sp])
        first = _read_all(main)
        rw._merge_stints_scratch(main, [sp])
        second = _read_all(main)
        assert first == second


@given(scenario=merge_scenario())
@settings(max_examples=20, deadline=None)
def test_untouched_games_preserved(scenario):
    base_rows, delta_rows, n_slices = scenario
    with tempfile.TemporaryDirectory() as td:
        tmp_path = Path(td)
        main = tmp_path / "main.duckdb"
        _write_main(main, list(base_rows), [])
        sp = tmp_path / "scratch.duckdb"
        _write_scratch(sp, list(delta_rows), [])
        rw._merge_stints_scratch(main, [sp])
        stints, _ = _read_all(main)
        delta_games = {r[0] for r in delta_rows}
        survivors = [r for r in stints if r[0] not in delta_games]
        expected = sorted([r for r in base_rows if r[0] not in delta_games],
                          key=lambda r: (r[0], r[1]))
        assert survivors == [tuple(r) for r in expected]
        keys = [(r[0], r[1]) for r in stints]
        assert len(keys) == len(set(keys))


def test_empty_scratch_leaves_main_untouched():
    with tempfile.TemporaryDirectory() as td:
        tmp_path = Path(td)
        main = tmp_path / "main.duckdb"
        rows = [("g001", 1, 10.0, 1), ("g002", 1, 20.0, 2)]
        _write_main(main, rows, [])
        sp = tmp_path / "scratch.duckdb"
        _write_scratch(sp, [], [])
        before = _read_all(main)
        rw._merge_stints_scratch(main, [sp])
        assert _read_all(main) == before
