"""Generative properties for _validate_readonly_sql — the read-only gate every
agent-written sql_exec query passes through."""
import random
import re
import string

import pytest
from hypothesis import given, seed, settings, strategies as st

from shared.tools.league.sql_schema import _validate_readonly_sql

PRESENT = {
    "silver_hist_shots",
    "silver_hist_player_seasons",
    "silver_team_boxscores",
    "gold_player_game_impact",
}
TABLES = sorted(PRESENT)
WRITE_WORDS = ["insert", "update", "delete", "drop", "alter", "create",
               "pragma", "attach", "copy", "vacuum", "detach"]


def ident(rng):
    return "".join(rng.choice(string.ascii_lowercase) for _ in range(rng.randint(3, 8)))


def pure_select(rng):
    table = rng.choice(TABLES)
    col = rng.choice(["pts", "player", "season", ident(rng)])
    where = ""
    if rng.random() < 0.5:
        lit = "".join(rng.choice(string.ascii_lowercase + " ") for _ in range(rng.randint(0, 12)))
        where = f" WHERE zone = '{lit}'"
    limit = f" LIMIT {rng.randint(1, 500)}" if rng.random() < 0.5 else ""
    return f"SELECT {col} FROM {table}{where}{limit}"


def test_pure_selects_over_declared_tables_always_pass():
    rng = random.Random(20261130)
    for _ in range(200):
        sql = pure_select(rng)
        out, used = _validate_readonly_sql(sql, PRESENT)
        assert out == sql.strip().rstrip(";").strip()
        assert set(used) <= PRESENT
        assert len(used) == 1


def test_write_leading_statements_always_rejected():
    rng = random.Random(20261131)
    for _ in range(100):
        word = rng.choice(WRITE_WORDS)
        table = rng.choice(TABLES)
        sql = f"{word.upper()} INTO {table} VALUES (1)" if word == "insert" else f"{word.upper()} TABLE {table}"
        with pytest.raises(ValueError):
            _validate_readonly_sql(sql, PRESENT)


def test_stacked_statements_always_rejected():
    rng = random.Random(20261132)
    for _ in range(100):
        first = pure_select(rng)
        second = pure_select(rng)
        with pytest.raises(ValueError):
            _validate_readonly_sql(first + "; " + second, PRESENT)


def test_undeclared_tables_always_rejected():
    rng = random.Random(20261133)
    for i in range(100):
        bogus = "silver_nope_" + str(i)
        sql = f"SELECT pts FROM {bogus}"
        with pytest.raises(ValueError, match="unknown or unavailable tables"):
            _validate_readonly_sql(sql, PRESENT)


def test_string_literals_carrying_write_keywords_never_rejected():
    rng = random.Random(20261134)
    for _ in range(100):
        word = rng.choice(WRITE_WORDS)
        table = rng.choice(TABLES)
        sql = f"SELECT player FROM {table} WHERE zone = '{word} corner'"
        out, used = _validate_readonly_sql(sql, PRESENT)
        assert set(used) <= PRESENT



def test_semicolons_anywhere_including_literals_are_rejected_as_policy():
    rng = random.Random(20261135)
    for _ in range(50):
        table = rng.choice(TABLES)
        sql = f"SELECT player FROM {table} WHERE note = 'x;y'"
        with pytest.raises(ValueError, match="stacked statements"):
            _validate_readonly_sql(sql, PRESENT)


def test_validator_is_deterministic_and_never_mutates_input():
    rng = random.Random(20261136)
    for _ in range(80):
        sql = pure_select(rng)
        snapshot = sql
        try:
            first = _validate_readonly_sql(sql, PRESENT)
            assert _validate_readonly_sql(sql, PRESENT) == first
        except ValueError:
            pass
        assert sql == snapshot


def test_non_select_leading_tokens_always_rejected():
    rng = random.Random(20261137)
    noise = st.text(alphabet="abcdefg123 ", min_size=0, max_size=10)
    for _ in range(60):
        prefix = "".join(rng.choice("abcdefg ") for _ in range(rng.randint(1, 5)))
        if re.match(r"(?i)\s*(select|with)\b", prefix):
            continue
        sql = prefix + " things"
        with pytest.raises(ValueError):
            _validate_readonly_sql(sql, PRESENT)
