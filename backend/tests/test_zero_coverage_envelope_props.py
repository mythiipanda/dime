import asyncio
import contextlib
import re
import socket
import sys
import tempfile
from datetime import date
from pathlib import Path

import duckdb
import pytest
from hypothesis import assume, given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.python_tools import catalogue
from shared import store
from shared.coverage import coverage_cache_clear
from shared.tools.league.draft_contracts import (
    _norm_draft_year,
    get_combine,
    get_draft_board,
    get_draft_model,
)
from shared.tools.league.sql_schema import rerun_sql
from shared.tools.shots.chart import _zones_for
from shared.tools.shots.search import search_shots
from shared.tools.shots.zones import ZONE_KEYS, ZONE_LABEL_MAP

EX = dict(max_examples=30, deadline=None, derandomize=True)
PRINTABLE = st.characters(min_codepoint=32, max_codepoint=126)


async def probe(item, kwargs):
    if getattr(item, "coroutine", None):
        return await item.ainvoke(kwargs)
    return item.invoke(kwargs)


def season_edge_kwargs(item, season):
    fields = getattr(item.args_schema, "model_fields", None) or {}
    if "season" not in fields:
        return None
    kwargs = {"season": season}
    for fname, field in fields.items():
        if fname == "season":
            continue
        if field.is_required():
            ann = str(field.annotation)
            if "str" in ann:
                kwargs[fname] = ""
            elif "int" in ann or "float" in ann:
                kwargs[fname] = 0
            else:
                return None
    return kwargs


def assert_envelope(res):
    assert isinstance(res, dict), f"tool returned {type(res).__name__}, not an envelope"
    assert "ok" in res, f"envelope missing ok key: {sorted(res)[:8]}"
    if res["ok"] is False:
        assert isinstance(res.get("error"), str) and res["error"].strip(), (
            "failure envelopes must carry a readable error")
    return res


def clear_warehouse_caches():
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    store.warehouse_identity_cache_clear()
    coverage_cache_clear()


@contextlib.contextmanager
def temp_warehouse(ddl):
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        path = root / "warehouse.duckdb"
        con = duckdb.connect(str(path))
        try:
            for statement in ddl:
                con.execute(statement)
        finally:
            con.close()
        old_db, old_lock = store.DB_PATH, store.LOCK_PATH
        store.DB_PATH = path
        store.LOCK_PATH = root / ".write.lock"
        clear_warehouse_caches()
        try:
            yield path
        finally:
            store.DB_PATH = old_db
            store.LOCK_PATH = old_lock
            clear_warehouse_caches()


def fake_warehouse_miss(table, where, params, fetch, season, entity="", limit=25,
                        live_first=False, ttl_s=None, live_on_static_miss=False):
    return [], {"source": "test-double", "error": "fixture miss", "season": season}


@contextlib.contextmanager
def blocked_network():
    original_create_connection = socket.create_connection
    original_getaddrinfo = socket.getaddrinfo

    def refuse_network(*args, **kwargs):
        raise OSError("network access disabled by registry boundary test")

    socket.create_connection = refuse_network
    socket.getaddrinfo = refuse_network
    try:
        yield
    finally:
        socket.create_connection = original_create_connection
        socket.getaddrinfo = original_getaddrinfo


@contextlib.contextmanager
def registry_boundary():
    catalogue()
    originals = {}
    for mod in list(sys.modules.values()):
        name = getattr(mod, "__name__", "")
        if name.startswith("shared.tools") and hasattr(mod, "_warehouse_or_live"):
            originals[mod] = getattr(mod, "_warehouse_or_live")
            setattr(mod, "_warehouse_or_live", fake_warehouse_miss)
    try:
        with temp_warehouse([
            "CREATE TABLE silver_boxscores (_season VARCHAR, GAME_ID VARCHAR, _entity VARCHAR, PLAYER_ID INTEGER, PTS INTEGER)",
        ]), blocked_network():
            yield
    finally:
        for mod, original in originals.items():
            setattr(mod, "_warehouse_or_live", original)


@contextlib.contextmanager
def sql_warehouse():
    with temp_warehouse([
        "CREATE TABLE silver_boxscores (_season VARCHAR, GAME_ID VARCHAR, _entity VARCHAR, PLAYER_ID INTEGER, PTS INTEGER)",
    ]):
        yield


def run_sql(sql):
    return asyncio.run(asyncio.wait_for(rerun_sql(sql), timeout=10))


def malformed_tail():
    return st.text(alphabet=PRINTABLE, min_size=1, max_size=20)


@given(tail=malformed_tail())
@settings(max_examples=3, deadline=None, derandomize=True)
def test_registry_malformed_season_tokens_stay_honest_envelopes(tail):
    season = "zz" + tail
    violators = []
    probed = 0
    with registry_boundary():
        for name, item in catalogue().items():
            kwargs = season_edge_kwargs(item, season)
            if kwargs is None:
                continue
            probed += 1
            try:
                res = asyncio.run(asyncio.wait_for(probe(item, kwargs), timeout=10))
            except Exception as exc:
                violators.append(f"{name}: raises {type(exc).__name__}")
                continue
            if not isinstance(res, dict) or "ok" not in res:
                violators.append(f"{name}: malformed envelope {type(res).__name__}")
            elif res["ok"] is False and not (
                    isinstance(res.get("error"), str) and res["error"].strip()):
                violators.append(f"{name}: failure envelope missing readable error")
    assert probed >= 90, f"registry probe coverage collapsed ({probed})"
    assert not violators, (
        "arbitrary malformed season tokens must stay inside the honest tool-envelope "
        f"boundary rather than raising or returning malformed results: {violators}")


@given(year=st.integers(min_value=1900, max_value=2300))
@settings(max_examples=60, deadline=None, derandomize=True)
def test_draft_calendar_year_acceptance_matches_coverage_bounds(year):
    latest = date.today().year + 1
    try:
        out = _norm_draft_year(str(year))
    except ValueError:
        assert year < 2008 or year > latest
    else:
        assert 2008 <= year <= latest
        assert out == str(year)


@given(start=st.integers(min_value=1900, max_value=2300))
@settings(max_examples=60, deadline=None, derandomize=True)
def test_draft_season_slug_acceptance_matches_end_year_coverage(start):
    latest = date.today().year + 1
    end_year = start + 1
    slug = f"{start}-{end_year % 100:02d}"
    try:
        out = _norm_draft_year(slug)
    except ValueError:
        assert end_year < 2008 or end_year > latest
    else:
        assert 2008 <= end_year <= latest
        assert out == str(end_year)


@given(text=st.text(max_size=30))
@settings(max_examples=80, deadline=None, derandomize=True)
def test_draft_malformed_text_raises_value_error_never_returns(text):
    stripped = text.strip()
    assume(stripped)
    assume(not re.fullmatch(r"(?:19|20)\d\d", stripped))
    assume(not re.fullmatch(r"\d{4}-\d{2}", stripped))
    with pytest.raises(ValueError, match="could not match"):
        _norm_draft_year(text)


@given(year=st.integers(min_value=1800, max_value=2300).filter(
    lambda year: year < 2008 or year > date.today().year + 1))
@settings(max_examples=12, deadline=None, derandomize=True)
def test_public_draft_tools_reject_every_out_of_coverage_year(year):
    for tool in (get_draft_board, get_draft_model, get_combine):
        res = tool.invoke({"season": str(year)})
        assert_envelope(res)
        assert res["ok"] is False


@given(tail=malformed_tail())
@settings(**EX)
def test_search_shots_rejects_arbitrary_malformed_season_tokens(tail):
    season = "zz" + tail
    res = search_shots.invoke({"season": season, "player": ""})
    assert_envelope(res)
    assert res["ok"] is False
    assert "season" in res["error"]


@given(start=st.one_of(
    st.integers(min_value=1000, max_value=2008),
    st.integers(min_value=date.today().year + 20, max_value=date.today().year + 80),
))
@settings(**EX)
def test_search_shots_rejects_valid_slugs_outside_coverage(start):
    season = f"{start}-{(start + 1) % 100:02d}"
    res = search_shots.invoke({"season": season, "player": ""})
    assert_envelope(res)
    assert res["ok"] is False
    assert "cover" in res["error"] or "season" in res["error"]


@given(noise=st.text(
    alphabet=st.characters(min_codepoint=32, max_codepoint=126, blacklist_characters="'"),
    max_size=24))
@settings(max_examples=40, deadline=None, derandomize=True)
def test_sql_unterminated_string_noise_is_honest_envelope(noise):
    sql = "SELECT * FROM silver_boxscores WHERE PTS = '" + noise
    with sql_warehouse():
        res = run_sql(sql)
    assert_envelope(res)
    assert res["ok"] is False
    assert "Traceback" not in res["error"]


@given(noise=st.text(
    alphabet=st.characters(min_codepoint=32, max_codepoint=126, blacklist_characters="')"),
    max_size=24))
@settings(max_examples=40, deadline=None, derandomize=True)
def test_sql_unbalanced_parenthesis_noise_is_honest_envelope(noise):
    sql = "SELECT * FROM silver_boxscores WHERE PTS IN (" + noise
    with sql_warehouse():
        res = run_sql(sql)
    assert_envelope(res)
    assert res["ok"] is False
    assert "Traceback" not in res["error"]


shot_label = st.sampled_from(list(ZONE_LABEL_MAP) + [
    "Backcourt", "Back Court", "Heave", "", None,
])
shot_area = st.sampled_from([
    "Left Corner", "Right Corner", "Center", "Left", "Right", "Back Court", None,
])
shot_coordinate = st.floats(min_value=-80.0, max_value=100.0,
                            allow_nan=False, allow_infinity=False, width=32)
shot_row = st.tuples(
    shot_label,
    shot_area,
    shot_coordinate,
    shot_coordinate,
    st.sampled_from(["0", "1"]),
)


def area_side(area):
    if area and str(area).startswith("Left"):
        return "L"
    if area and str(area).startswith("Right"):
        return "R"
    return "C"


def expected_zone_rows(rows):
    expected = {}
    for label, area, x, y, made in rows:
        zone = ZONE_LABEL_MAP.get(label)
        if zone is None:
            continue
        region = f"{label}|{area_side(area)}"
        key = region + "\x1f" + zone
        entry = expected.setdefault(key, {"att": 0, "makes": 0, "x": 0.0, "y": 0.0})
        entry["att"] += 1
        entry["makes"] += 1 if made == "1" else 0
        entry["x"] += float(x)
        entry["y"] += float(y)
    return expected


@given(rows=st.lists(shot_row, min_size=0, max_size=30))
@settings(max_examples=50, deadline=None, derandomize=True)
def test_zone_aggregation_contains_exactly_mapped_halfcourt_zone_rows(rows):
    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE silver_shots (SHOT_ZONE_BASIC VARCHAR, SHOT_ZONE_AREA VARCHAR, "
            "LOC_X DOUBLE, LOC_Y DOUBLE, SHOT_MADE_FLAG VARCHAR)")
        if rows:
            con.executemany("INSERT INTO silver_shots VALUES (?, ?, ?, ?, ?)", rows)
        result = _zones_for(con, "TRUE", [])
    finally:
        con.close()
    expected = expected_zone_rows(rows)
    assert set(result) == set(expected)
    assert sum(zone["att"] for zone in result.values()) == sum(
        row["att"] for row in expected.values())
    for key, want in expected.items():
        got = result[key]
        assert got["zone"] in ZONE_KEYS
        assert got["att"] == want["att"]
        assert got["makes"] == want["makes"]
        assert got["x"] == pytest.approx(round(want["x"] / want["att"] / 10.0, 1), abs=0.051)
        assert got["y"] == pytest.approx(round(want["y"] / want["att"] / 10.0, 1), abs=0.051)


def test_backcourt_only_rows_never_reach_zone_aggregation():
    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE silver_shots (SHOT_ZONE_BASIC VARCHAR, SHOT_ZONE_AREA VARCHAR, "
            "LOC_X DOUBLE, LOC_Y DOUBLE, SHOT_MADE_FLAG VARCHAR)")
        rows = [
            ("Backcourt", "Back Court", 0.0, 70.0, "0"),
            ("Heave", "Back Court", -5.0, 62.0, "1"),
            (None, "Back Court", 4.0, 55.0, "0"),
        ]
        con.executemany("INSERT INTO silver_shots VALUES (?, ?, ?, ?, ?)", rows)
        assert _zones_for(con, "TRUE", []) == {}
    finally:
        con.close()
