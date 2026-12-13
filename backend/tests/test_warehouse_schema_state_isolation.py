import time

from shared import store
from shared.tools.league import sql_schema
from shared.tools.sql_exec import _rewrite_mmss_casts

PROBE_QUERY = ("SELECT teamTricode, CAST(minutes AS DOUBLE) "
               "FROM silver_boxscores GROUP BY teamTricode")


def _poison_schema_cache():
    sql_schema._schema_cache["at"] = time.monotonic()
    sql_schema._schema_cache["db"] = sql_schema._warehouse_cache_key()
    sql_schema._schema_cache["present"] = ["silver_player_season"]
    sql_schema._schema_cache["cols"] = {
        "silver_player_season": {"PLAYER": {"type": "VARCHAR"}}}


def test_deliberate_schema_poison_breaks_mmss_rewrite():
    rewritten, cols = _rewrite_mmss_casts(PROBE_QUERY)
    assert cols == ["minutes"], "precondition: clean worker rewrites mmss"
    _poison_schema_cache()
    rewritten, cols = _rewrite_mmss_casts(PROBE_QUERY)
    assert cols == [], "precondition: poisoned schema cache suppresses the rewrite"


def test_schema_state_restored_after_poisoning_test():
    rewritten, cols = _rewrite_mmss_casts(PROBE_QUERY)
    assert cols == ["minutes"], (
        "schema cache leaked across tests — the isolation fixture is not restoring state")


def test_deliberate_span_poison_then_clean():
    sql_schema._season_span_cache["at"] = time.monotonic()
    sql_schema._season_span_cache["spans"] = {"silver_boxscores": ("1800-01", "1800-02")}
    assert sql_schema._season_span_cache["spans"].get("silver_boxscores") == ("1800-01", "1800-02")


def test_span_state_restored_after_poisoning_test():
    spans = sql_schema._season_span_cache.get("spans") or {}
    assert spans.get("silver_boxscores") != ("1800-01", "1800-02"), (
        "season span cache leaked across tests — the isolation fixture is not restoring state")
