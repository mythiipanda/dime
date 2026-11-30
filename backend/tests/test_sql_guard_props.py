import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hypothesis import given, settings, assume
import hypothesis.strategies as st

from shared.tools.league.sql_schema import _validate_readonly_sql
from shared.tools.sql_exec import _strip_leading_comments

PRESENT = {"silver_games", "silver_players", "silver_boxscores", "silver_salaries"}
COLS = {"silver_games": ["game_id", "team_id", "pts"],
        "silver_players": ["player_id", "player_name"],
        "silver_boxscores": ["game_id", "player_id", "pts", "reb"],
        "silver_salaries": ["player_id", "team_id", "cap_hit"]}

WRITE_WORDS = ["insert", "update", "delete", "drop", "alter", "create",
               "pragma", "attach", "copy", "vacuum", "detach"]


def valid_select():
    table = st.sampled_from(sorted(PRESENT))
    col = st.sampled_from(["game_id", "player_id", "pts", "team_id", "*"])
    limit = st.integers(min_value=1, max_value=500)
    return st.builds(
        lambda t, c, n: f"SELECT {c} FROM {t} LIMIT {n}",
        table, col, limit)


def case_variant(word):
    return st.builds(
        lambda bits: "".join(ch.upper() if b else ch.lower() for ch, b in zip(word, bits)),
        st.lists(st.booleans(), min_size=len(word), max_size=len(word)))


class TestSqlGuardProps(unittest.TestCase):

    @settings(max_examples=200, deadline=None)
    @given(valid_select())
    def test_valid_readonly_queries_pass(self, sql):
        out, used = _validate_readonly_sql(sql, PRESENT)
        self.assertTrue(set(used) <= PRESENT)
        self.assertEqual(out.strip().rstrip(";"), sql.strip().rstrip(";"))

    @settings(max_examples=200, deadline=None)
    @given(valid_select(), st.sampled_from(WRITE_WORDS), st.data())
    def test_write_keywords_in_any_case_never_pass(self, sql, word, data):
        mixed = data.draw(case_variant(word))
        injected = sql.replace("SELECT", f"SELECT /* x */ {mixed}", 1)
        with self.assertRaises(ValueError):
            _validate_readonly_sql(injected, PRESENT)

    @settings(max_examples=150, deadline=None)
    @given(valid_select(), st.sampled_from(sorted(PRESENT)))
    def test_stacked_statements_never_pass(self, sql, table):
        stacked = sql + f"; SELECT * FROM {table}"
        with self.assertRaises(ValueError):
            _validate_readonly_sql(stacked, PRESENT)

    @settings(max_examples=150, deadline=None)
    @given(valid_select(), st.text(alphabet=st.characters(whitelist_categories=("Ll",)), min_size=3, max_size=12))
    def test_unknown_tables_never_pass(self, sql, junk):
        junk = "zz" + junk
        assume(junk.lower() not in {t.lower() for t in PRESENT})
        table = next(t for t in PRESENT if t in sql)
        injected = sql.replace(table, junk, 1)
        assert injected != sql
        with self.assertRaises(ValueError):
            _validate_readonly_sql(injected, PRESENT)

    @settings(max_examples=200, deadline=None)
    @given(st.text(min_size=0, max_size=300))
    def test_arbitrary_input_raises_only_valueerror(self, sql):
        try:
            _validate_readonly_sql(sql, PRESENT)
        except ValueError:
            pass
        except Exception as exc:
            self.fail(f"non-ValueError escape: {type(exc).__name__}: {exc}")

    @settings(max_examples=150, deadline=None)
    @given(valid_select(), st.sampled_from(["read_csv", "read_parquet", "parquet_scan", "glob", "read_json"]))
    def test_table_free_scan_functions_never_pass(self, sql, fn):
        injected = f"SELECT * FROM {fn}('/etc/passwd')"
        with self.assertRaises(ValueError):
            _validate_readonly_sql(injected, PRESENT)

    @settings(max_examples=150, deadline=None)
    @given(valid_select(), st.data())
    def test_cte_wrapping_write_never_pass(self, sql, data):
        word = data.draw(case_variant("delete"))
        cte = f"WITH evil AS (SELECT 1) {word} FROM silver_games"
        with self.assertRaises(ValueError):
            _validate_readonly_sql(cte, PRESENT)

    @settings(max_examples=100, deadline=None)
    @given(valid_select())
    def test_comments_and_subqueries_on_valid_sql_still_pass(self, sql):
        commented = f"/* analysis */ {sql} -- trailing note"
        stripped = _strip_leading_comments(commented)
        out, used = _validate_readonly_sql(stripped, PRESENT)
        self.assertTrue(set(used) <= PRESENT)
        subq = f"SELECT * FROM ({sql}) sub"
        out2, used2 = _validate_readonly_sql(subq, PRESENT)
        self.assertTrue(set(used2) <= PRESENT)

    @settings(max_examples=120, deadline=None)
    @given(valid_select())
    def test_write_keyword_inside_string_literal_is_safe_to_pass(self, sql):
        literal_sql = sql.replace("SELECT", "SELECT 'drop table x' AS note,", 1)
        try:
            _validate_readonly_sql(literal_sql, PRESENT)
        except ValueError:
            self.fail(f"keyword inside string literal must not trip the write guard: {literal_sql}")


if __name__ == "__main__":
    unittest.main()
