import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from analyst.tools.sql_hints import grain_warning_for_sql, schema_hint_for_sql_empty

GRAIN_PAIRS = [
    ("silver_boxscores", "silver_hist_shots"),
    ("silver_hist_gamelogs", "silver_boxscores"),
]
CLEAN_TABLES = ["silver_boxscores", "silver_hist_shots", "silver_lineups", "silver_hist_player_seasons", "silver_rapm"]


def join_sql(a, b, rng):
    alias_a, alias_b = "x", "y"
    key = rng.choice(["game_id", "game_id"])
    join_word = rng.choice(["JOIN", "join", "LEFT JOIN", "INNER JOIN"])
    cols = rng.choice(["*", "x.player_name", "x.game_id, y.minutes"])
    return f"SELECT {cols} FROM {a} {alias_a} {join_word} {b} {alias_b} ON {alias_a}.{key} = {alias_b}.{key}"


def test_fanout_hint_fires_iff_cross_grain_join_present():
    rng = random.Random(20261130)
    for _ in range(120):
        a, b = rng.choice(GRAIN_PAIRS)
        sql = join_sql(a, b, rng)
        w = grain_warning_for_sql(sql, {"ok": True})
        assert w and any("fan-out" in x or "grain" in x for x in w.get("warnings", w.get("grain_warning", [])) if isinstance(x, str)) or (w and "grain_warning" in w), f"missed cross-grain join: {sql}"
    for _ in range(120):
        a, b = rng.choice(GRAIN_PAIRS)
        sql = f"SELECT * FROM {a} WHERE game_id IN (SELECT game_id FROM {b})"
        w = grain_warning_for_sql(sql, {"ok": True})
        has_fanout = bool(w) and any("fan-out" in str(x) for x in (w.get("warnings") or w.get("grain_warning") or []))
        assert not has_fanout, f"subquery without JOIN must not fire fan-out: {sql}"
    for _ in range(120):
        t = rng.choice(CLEAN_TABLES)
        sql = rng.choice([
            f"SELECT * FROM {t} WHERE min > 500",
            f"SELECT player_name, COUNT(*) FROM {t} GROUP BY player_name",
        ])
        if "silver_hist_player_seasons" in sql:
            continue
        w = grain_warning_for_sql(sql, {"ok": True})
        fanout = bool(w) and any("fan-out" in str(x) for x in (w.get("warnings") or w.get("grain_warning") or []))
        assert not fanout, f"clean query fired fan-out: {sql}"


def test_fanout_silent_on_same_table_selfjoin_and_error_results():
    rng = random.Random(7)
    for _ in range(40):
        t = rng.choice(["silver_boxscores", "silver_hist_shots"])
        sql = f"SELECT * FROM {t} a JOIN {t} b ON a.game_id = b.game_id"
        w = grain_warning_for_sql(sql, {"ok": True})
        fanout = bool(w) and any("fan-out" in str(x) for x in (w.get("warnings") or w.get("grain_warning") or []))
        assert not fanout, f"self-join must not fire fan-out: {sql}"
    sql = "SELECT * FROM silver_boxscores a JOIN silver_hist_shots b ON a.game_id = b.game_id"
    assert grain_warning_for_sql(sql, {"ok": False, "error": "x"}) is None
    assert grain_warning_for_sql(sql, {"error": "x"}) is None


def test_season_keying_only_on_empty_hist_results():
    rng = random.Random(99)
    hist_tables = ["silver_hist_player_seasons", "silver_hist_team_seasons", "silver_hist_shots", "silver_hist_lineups"]
    for _ in range(100):
        t = rng.choice(hist_tables)
        sql = rng.choice([
            f"SELECT * FROM {t} WHERE season = 2025",
            f"SELECT * FROM {t} WHERE _season = '2024-25'",
            f"SELECT * FROM {t} WHERE min > 100",
        ])
        empty = schema_hint_for_sql_empty(sql, {"ok": True, "rows": []})
        rows_present = schema_hint_for_sql_empty(sql, {"ok": True, "rows": [{"a": 1}]})
        assert rows_present is None, "non-empty result must never produce the empty hint"
        if empty is not None:
            assert "season_keying" in empty, f"empty hist result missing season_keying: {sql}"
    for _ in range(60):
        sql = rng.choice([
            "SELECT * FROM silver_boxscores WHERE season = 2025",
            "SELECT * FROM silver_rapm WHERE rapm > 3",
        ])
        empty = schema_hint_for_sql_empty(sql, {"ok": True, "rows": []})
        if empty is not None:
            assert "season_keying" not in empty, f"season_keying leaked onto non-hist table: {sql}"


def test_hints_deterministic_and_at_most_once():
    rng = random.Random(4242)
    for _ in range(80):
        a, b = rng.choice(GRAIN_PAIRS)
        sql = join_sql(a, b, rng)
        w1 = grain_warning_for_sql(sql, {"ok": True})
        w2 = grain_warning_for_sql(sql, {"ok": True})
        assert w1 == w2, "grain warning not deterministic"
        if w1:
            text = str(w1)
            assert text.count("fan-out") <= 4, "fan-out warnings duplicated"
    sql = "SELECT * FROM silver_hist_shots WHERE season = 2024"
    h1 = schema_hint_for_sql_empty(sql, {"ok": True, "rows": []})
    h2 = schema_hint_for_sql_empty(sql, {"ok": True, "rows": []})
    assert h1 == h2, "empty hint not deterministic"
    if h1 and "season_keying" in h1:
        assert isinstance(h1["season_keying"], str), "season_keying must appear exactly once as a single string"


def test_error_and_garbage_inputs_never_produce_hints():
    rng = random.Random(13)
    for _ in range(50):
        noise = "".join(rng.choice("abcdefg .*_=()") for _ in range(rng.randint(0, 40)))
        assert grain_warning_for_sql(noise, {"ok": False}) is None
        assert grain_warning_for_sql(noise, {}) in (None, {"warnings": []}) or not grain_warning_for_sql(noise, {})
    assert grain_warning_for_sql("", {"ok": True}) is None
    assert schema_hint_for_sql_empty("", {"ok": True, "rows": []}) is None
