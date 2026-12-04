import re
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.sql_exec import TABLES, _mentioned_table_schema

EX = dict(max_examples=40, deadline=None, derandomize=True)


def catalog_tables():
    from shared.tools.sql_exec import _get_warehouse_schema
    try:
        _, columns = _get_warehouse_schema()
        return sorted(name for name in TABLES if name in columns)
    except Exception:
        pytest.skip("warehouse schema catalog unavailable")


noise = st.text(alphabet="abcdefg12345 *_(),=", max_size=40)


@given(data=st.data())
@settings(**EX)
def test_fires_exactly_when_declared_table_mentioned_as_word(data):
    tables = catalog_tables()
    table = data.draw(st.sampled_from(tables))
    pre = data.draw(noise)
    post = data.draw(noise)
    query = f"{pre} {table} {post}"
    out = _mentioned_table_schema(query)
    assert table in out, (query, list(out))


@given(data=st.data())
@settings(**EX)
def test_never_fires_on_table_embedded_in_longer_word(data):
    tables = catalog_tables()
    table = data.draw(st.sampled_from(tables))
    query = f"SELECT * FROM x{table}_y LIMIT 1"
    out = _mentioned_table_schema(query)
    assert table not in out, (query, list(out))


@given(query=st.text(max_size=200))
@settings(**EX)
def test_output_bounded_to_three_tables_and_eighty_columns(query):
    out = _mentioned_table_schema(query)
    assert len(out) <= 3
    for name, spec in out.items():
        assert len(spec.split(", ")) <= 80 or spec.count(",") < 80


@given(query=st.text(max_size=200))
@settings(**EX)
def test_output_only_contains_declared_tables(query):
    tables = set(catalog_tables())
    out = _mentioned_table_schema(query)
    for name in out:
        assert name in tables


@given(query=st.text(max_size=200))
@settings(**EX)
def test_keys_match_word_mentions(query):
    tables = catalog_tables()
    out = _mentioned_table_schema(query)
    for name in tables:
        mentioned = bool(re.search(rf"\b{re.escape(name)}\b", query, re.I))
        if mentioned and len(out) < 3 or name in out:
            assert mentioned or name not in out
        if not mentioned:
            assert name not in out, (name, query)


def test_success_results_never_carry_table_schema():
    import asyncio
    pytest.importorskip("duckdb")
    warehouse = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"
    if not warehouse.exists():
        pytest.skip("warehouse fixture unavailable")
    from shared.tools.sql_exec import sql_exec
    result = asyncio.run(sql_exec.ainvoke({"sql": "SELECT 1 AS one"}))
    if not result.get("ok"):
        pytest.skip("kernel unavailable in this environment")
    assert "table_schema" not in result


def test_failure_results_carry_schema_and_hint_when_table_mentioned():
    import asyncio
    pytest.importorskip("duckdb")
    warehouse = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"
    if not warehouse.exists():
        pytest.skip("warehouse fixture unavailable")
    from shared.tools.sql_exec import sql_exec
    result = asyncio.run(sql_exec.ainvoke({"sql":
        "SELECT nonexistent_col_xyz FROM silver_boxscores LIMIT 1"}))
    if result.get("ok"):
        pytest.skip("query unexpectedly succeeded — column exists now")
    assert result.get("ok") is False
    schema = result.get("table_schema") or {}
    assert "silver_boxscores" in schema
    hint = result.get("recovery_hint") or ""
    assert "do not probe" in hint


@given(data=st.data())
@settings(**EX)
def test_columns_named_are_real_catalog_columns(data):
    from shared.tools.sql_exec import _get_warehouse_schema
    try:
        _, columns = _get_warehouse_schema()
    except Exception:
        pytest.skip("warehouse schema catalog unavailable")
    tables = catalog_tables()
    picked = data.draw(st.lists(st.sampled_from(tables), min_size=1, max_size=3, unique=True))
    query = "SELECT * FROM " + " JOIN ".join(picked)
    out = _mentioned_table_schema(query)
    for name, spec in out.items():
        real = {c.lower() for c in (columns.get(name) or {})}
        if not real:
            continue
        import re as _re
        flattened = spec
        while True:
            collapsed = _re.sub(r"\([^()]*\)", "", flattened)
            if collapsed == flattened:
                break
            flattened = collapsed
        for piece in flattened.split(", "):
            m = _re.match(r"^([A-Za-z_][A-Za-z_0-9]*)\s+(VARCHAR|BIGINT|DOUBLE|INTEGER|BOOLEAN|DATE|TIMESTAMP|FLOAT|REAL|TEXT|INT)\b", piece.strip())
            if not m:
                continue
            assert m.group(1).lower() in real, (name, piece)


@given(query=st.text(max_size=200))
@settings(**EX)
def test_deterministic_same_query_same_payload(query):
    first = _mentioned_table_schema(query)
    second = _mentioned_table_schema(query)
    assert first == second
    assert list(first.keys()) == list(second.keys())


@given(data=st.data())
@settings(**EX)
def test_every_referenced_table_present_when_three_or_fewer(data):
    tables = catalog_tables()
    picked = data.draw(st.lists(st.sampled_from(tables), min_size=1, max_size=3, unique=True))
    query = "SELECT * FROM " + ", ".join(picked)
    out = _mentioned_table_schema(query)
    for name in picked:
        assert name in out, (name, query, list(out))


@given(data=st.data())
@settings(**EX)
def test_payload_size_bounded_in_chars(data):
    query = data.draw(st.text(max_size=300))
    out = _mentioned_table_schema(query)
    total = sum(len(k) + len(v) for k, v in out.items())
    assert total <= 3 * 40 + 3 * 80 * 30, total


def _split_payload_pieces(spec: str) -> list[str]:
    flattened = spec
    while True:
        collapsed = re.sub(r"\([^()]*\)", "", flattened)
        if collapsed == flattened:
            break
        flattened = collapsed
    return [piece.strip() for piece in flattened.split(", ") if piece.strip()]


def test_payload_columns_are_real_top_level_columns_no_struct_phantoms():
    from shared.tools.sql_exec import _get_warehouse_schema
    try:
        _, columns = _get_warehouse_schema()
    except Exception:
        pytest.skip("warehouse schema catalog unavailable")
    for table in sorted(name for name in TABLES if name in columns):
        out = _mentioned_table_schema(f"SELECT * FROM {table}")
        assert table in out
        real = set(columns[table])
        for piece in _split_payload_pieces(out[table]):
            assert any(piece == col or piece.startswith(f"{col} ")
                       for col in real), (table, piece)


def test_compact_types_never_fracture_into_phantom_columns():
    from shared.tools.sql_exec import _get_warehouse_schema
    try:
        _, columns = _get_warehouse_schema()
    except Exception:
        pytest.skip("warehouse schema catalog unavailable")
    for table in sorted(name for name in TABLES if name in columns):
        out = _mentioned_table_schema(f"SELECT {table} FROM {table}")
        spec = out.get(table, "")
        for piece in _split_payload_pieces(spec):
            head = piece.split(" — ", 1)[0]
            assert len(head) < 120, (table, head[:80])
            assert "…" not in head or "STRUCT" in head, (table, head[:80])
