import asyncio
import json
import importlib
import importlib.util
import duckdb
import pytest
from shared import store
from shared.tools import shared as shared_mod

sql_exec_mod = importlib.import_module("shared.tools.sql_exec")
sql_info_schema_mod = importlib.import_module("shared.tools.sql_info_schema")


def _scipy_stats_sklearn_available() -> bool:
    try:
        import scipy.stats
        from sklearn.linear_model import Ridge
        return bool(scipy.stats and Ridge)
    except Exception:
        return False


@pytest.fixture()
def warehouse(monkeypatch, tmp_path):
    wh = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(wh))
    try:
        con.execute("CREATE TABLE silver_standings (TEAM TEXT, WINS INTEGER, _season TEXT)")
        con.execute("INSERT INTO silver_standings VALUES ('OKC', 68, '2025-26'), ('CLE', 64, '2025-26'), ('BOS', 61, '2025-26')")
    finally:
        con.close()
    monkeypatch.setenv("DIME_WAREHOUSE", str(wh))
    monkeypatch.setattr(store, "WAREHOUSE", wh, raising=False)
    monkeypatch.setattr(store, "DB_PATH", wh, raising=False)
    monkeypatch.setattr(store, "connect", lambda **_kw: duckdb.connect(str(wh)))
    return wh


def test_run_python_scientific_libraries_and_duckdb(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "ws"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))
    code = """
import numpy as np
import scipy.linalg
import polars as pl
import matplotlib.pyplot as plt

rows = con.execute("SELECT ROW_NUMBER() OVER (ORDER BY WINS DESC) AS idx, TEAM, WINS FROM silver_standings").fetchall()
df = pl.DataFrame(rows, schema=["idx", "TEAM", "WINS"], orient="row")
X = np.column_stack([df["idx"].to_numpy(), np.ones(df.height)])
y = df["WINS"].to_numpy().astype(float)
lam = 1.0
coef = scipy.linalg.solve(X.T @ X + lam * np.eye(2), X.T @ y)
fig, ax = plt.subplots()
ax.bar(df["TEAM"].to_list(), df["WINS"].to_list())
fig.savefig("standings.png")
plt.close(fig)
print("SCIENTIFIC_OK")
out = {"slope": float(coef[0]), "rows": int(df.height)}
"""
    res = shared_mod.run_python.invoke({"code": code})
    assert res["ok"] is True
    assert "SCIENTIFIC_OK" in res["stdout"]
    assert res["rows"]["out"]["rows"] == 3
    assert isinstance(res["rows"]["out"]["slope"], float)
    assert "standings.png" in res["workspace_files"]


@pytest.mark.skipif(not _scipy_stats_sklearn_available(), reason="host Python scipy.stats/sklearn wheel unavailable")
def test_run_python_scipy_stats_and_sklearn_ridge(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "ws_sk"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))
    code = """
import numpy as np
import scipy.stats
from sklearn.linear_model import Ridge

rows = con.execute("SELECT ROW_NUMBER() OVER (ORDER BY WINS DESC) AS idx, WINS FROM silver_standings").fetchall()
idx = np.array([r[0] for r in rows], dtype=float)
y = np.array([r[1] for r in rows], dtype=float)
reg = Ridge(alpha=1.0).fit(idx.reshape(-1, 1), y)
corr = scipy.stats.pearsonr(idx, y).statistic
out = {"coef": float(reg.coef_[0]), "corr": float(corr), "rows": len(rows)}
"""
    res = shared_mod.run_python.invoke({"code": code})
    assert res["ok"] is True
    assert res["rows"]["out"]["rows"] == 3
    assert isinstance(res["rows"]["out"]["coef"], float)


def test_run_python_persists_thread_workspace_files_across_calls(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "thread_ws"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-secret-must-not-leak")

    res1 = shared_mod.run_python.invoke({"code": """
from pathlib import Path
import os
import polars as pl
assert "OPENROUTER_API_KEY" not in os.environ
pl.DataFrame({"team": ["OKC", "CLE"], "wins": [68, 64]}).write_parquet("cached.parquet")
out = {"saved": True, "ws": str(Path.cwd())}
"""})
    assert res1["ok"] is True
    assert "cached.parquet" in res1["workspace_files"]

    res2 = shared_mod.run_python.invoke({"code": """
import polars as pl
df = pl.read_parquet("cached.parquet")
out = {"count": int(df.height), "max_wins": int(df["wins"].max())}
"""})
    assert res2["ok"] is True
    assert res2["rows"]["out"] == {"count": 2, "max_wins": 68}


def test_run_python_readonly_duckdb_and_recovery_hint(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "ro_ws"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))
    res_write = shared_mod.run_python.invoke({"code": """
con.execute("CREATE TABLE bad_table (x INT)")
"""})
    assert res_write["ok"] is False

    res_missing = shared_mod.run_python.invoke({"code": """
out = con.execute("SELECT * FROM missing_table_xyz").fetchall()
"""})
    assert res_missing["ok"] is False
    assert "Valid tables:" in res_missing["recovery_hint"]
    assert "silver_standings" in res_missing["recovery_hint"]


def test_sql_exec_zero_rows_and_long_sql_and_recovery_hint(warehouse, monkeypatch):
    padding = " " * 9000
    long_sql = f"SELECT TEAM, WINS FROM silver_standings WHERE WINS = 999999{padding}"
    assert len(long_sql) > 8000

    res_empty = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": long_sql}))
    assert res_empty["ok"] is True
    assert res_empty["rows"] == []
    assert res_empty["row_count"] == 0
    assert res_empty["meta"]["empty_observation"] is True

    monkeypatch.setenv("DIME_STRICT_NONEMPTY_SQL", "1")
    res_strict = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT TEAM FROM silver_standings WHERE WINS = 999999"}))
    assert res_strict["ok"] is False

    monkeypatch.delenv("DIME_STRICT_NONEMPTY_SQL", raising=False)
    res_err = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT nonexistent_col FROM silver_standings"}))
    assert res_err["ok"] is False
    assert "recovery_hint" in res_err
    assert "warehouse_schema" in res_err["recovery_hint"]

    res_typo = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT WINSX FROM silver_standings"}))
    assert res_typo["ok"] is False
    assert "silver_standings.WINS" in res_typo["recovery_hint"]


def test_sql_exec_refusal_hints_steer_to_warehouse_schema(warehouse):
    res_describe = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "DESCRIBE silver_standings"}))
    assert res_describe["ok"] is True
    assert any(r.get("column_name") == "TEAM" for r in res_describe["rows"])

    res_show = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SHOW TABLES"}))
    assert res_show["ok"] is True
    assert any(str(r.get("table_name", "")).startswith("silver_") for r in res_show["rows"])

    res_info = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT table_name FROM information_schema.tables"}))
    assert res_info["ok"] is True
    assert any(str(r.get("table_name", "")).startswith("silver_") for r in res_info["rows"])

    res_info_cols = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='silver_standings'"}))
    assert res_info_cols["ok"] is True
    assert any(r.get("column_name") == "TEAM" for r in res_info_cols["rows"])

    res_catalog_fn = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT * FROM warehouse_schema()"}))
    assert res_catalog_fn["ok"] is False
    assert "warehouse_schema" in res_catalog_fn["recovery_hint"]

    res_guess = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT * FROM silver_bbref_gamelogs_2024_25"}))
    assert res_guess["ok"] is False
    assert "declared silver" in res_guess["recovery_hint"]
    assert "warehouse_schema" in res_guess["recovery_hint"]
def test_run_python_relative_connect_hint_points_at_con(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "ws_scratch"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))
    res = shared_mod.run_python.invoke({"code": """
import duckdb
fresh = duckdb.connect("warehouse.duckdb")
rows = fresh.execute("SELECT * FROM silver_boxscores LIMIT 5").fetchall()
out = rows
"""})
    assert res["ok"] is False
    assert "does not exist" in res["error"]
    assert "preloaded `con`" in res["recovery_hint"]
    assert "silver_standings" in res["recovery_hint"]
    assert (ws / "warehouse.duckdb").exists()


def test_run_python_syntax_hints_for_js_and_raw_sql(warehouse, tmp_path, monkeypatch):
    ws = tmp_path / "ws_syn"
    ws.mkdir()
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(ws))

    res_js = shared_mod.run_python.invoke({"code":
        "const rows = con.execute(`SELECT * FROM silver_standings`)"})
    assert res_js["ok"] is False
    assert "not JavaScript" in res_js["recovery_hint"]

    res_ret = shared_mod.run_python.invoke({"code":
        "tables = con.execute('SHOW TABLES').fetchall()\nreturn tables"})
    assert res_ret["ok"] is False
    assert "not JavaScript" in res_ret["recovery_hint"]

    res_sql = shared_mod.run_python.invoke({"code":
        "SELECT TEAM, WINS FROM silver_standings ORDER BY WINS DESC"})
    assert res_sql["ok"] is False
    assert "con.execute" in res_sql["recovery_hint"]
    assert "sql_exec" in res_sql["recovery_hint"]

    res_plain = shared_mod.run_python.invoke({"code":
        "rows = con.execute('SELECT TEAM FROM silver_standings').fetchall()\nout = rows["})
    assert res_plain["ok"] is False
    assert "syntax" in res_plain["recovery_hint"].lower()

    res_store = shared_mod.run_python.invoke({"code":
        "store('cohort', [1, 2, 3])"})
    assert res_store["ok"] is False
    assert "codemode" in res_store["recovery_hint"]

    res_load = shared_mod.run_python.invoke({"code":
        "vals = load('cohort')\nout = vals"})
    assert res_load["ok"] is False
    assert "codemode" in res_load["recovery_hint"]


def test_sql_exec_binder_hint_names_column_and_candidates(warehouse):
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT team_abbreviation FROM silver_standings"}))
    assert res["ok"] is False
    hint = res["recovery_hint"]
    assert "'team_abbreviation'" in hint
    assert "silver_standings" in hint

    res_func = asyncio.run(sql_exec_mod.sql_exec.ainvoke(
        {"sql": "SELECT sum(TEAM) FROM silver_standings"}))
    assert res_func["ok"] is False
    assert "CAST" in res_func["recovery_hint"]

def test_run_python_persistent_namespace_roundtrip(tmp_path, monkeypatch):
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(tmp_path))
    monkeypatch.setenv("DIME_PY_PERSIST_NS", "1")
    from shared.tools.shared import run_python
    first = run_python.invoke({"code": "x = 41\nprint('set')"})
    assert first.get("ok") is True
    second = run_python.invoke({"code": "out = x + 1"})
    assert second.get("ok") is True
    rows = second.get("rows") or {}
    assert rows.get("out") == 42
    assert "x" in str(rows.get("namespace") or "")


def test_run_python_namespace_off_by_default(tmp_path, monkeypatch):
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(tmp_path))
    monkeypatch.delenv("DIME_PY_PERSIST_NS", raising=False)
    from shared.tools.shared import run_python
    first = run_python.invoke({"code": "y = 5"})
    assert first.get("ok") is True
    assert not (tmp_path / ".dime_py_ns.pkl").exists()


def test_sql_exec_capped_result_carries_truncation_note(warehouse):
    con = duckdb.connect(str(warehouse))
    try:
        con.execute(
            "INSERT INTO silver_standings "
            "SELECT 'T' || i::TEXT, i, '2025-26' FROM range(3, 260) AS t(i)")
    finally:
        con.close()
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT TEAM, WINS FROM silver_standings"}))
    meta = res["meta"]
    assert meta["capped"] is True
    assert meta["total_rows"] == 260
    assert "truncated to 200 of 260 rows" in meta["truncation_note"]
    assert "LIMIT ... OFFSET" in meta["truncation_note"]
    res_small = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "SELECT TEAM, WINS FROM silver_standings WHERE WINS < 70"}))
    assert "truncation_note" not in res_small["meta"]


def test_information_schema_columns_preserves_projection_filter_order_and_limit(warehouse):
    filtered = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'silver_standings' AND column_name LIKE 'W%'
        ORDER BY column_name
    """}))
    assert filtered["ok"] is True
    assert filtered["columns"] == ["column_name"]
    assert filtered["rows"] == [{"column_name": "WINS"}]
    assert filtered["row_count"] == 1
    assert filtered["meta"]["catalog_evaluation"] == "declared_columns_sql"
    assert filtered["meta"]["total_rows"] == 1

    limited = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_name = 'silver_standings'
        ORDER BY ordinal_position
        LIMIT 2
    """}))
    assert limited["ok"] is True
    assert [row["column_name"] for row in limited["rows"]] == ["TEAM", "WINS"]
    assert limited["rows"][0]["data_type"] == "VARCHAR"
    assert limited["row_count"] == 2

    grouped = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT table_name, COUNT(*) AS n
        FROM information_schema.columns
        WHERE table_schema = 'main'
        GROUP BY table_name
    """}))
    assert grouped["ok"] is True
    assert {"table_name": "silver_standings", "n": 3} in grouped["rows"]


def test_information_schema_columns_result_is_row_capped(warehouse):
    con = duckdb.connect(str(warehouse))
    try:
        for index in range(205):
            con.execute(f"ALTER TABLE silver_standings ADD COLUMN probe_{index:03d} INTEGER")
    finally:
        con.close()
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'silver_standings'
        ORDER BY ordinal_position
    """}))
    assert res["ok"] is True
    assert res["row_count"] == 200
    assert len(res["rows"]) == 200
    assert res["meta"]["total_rows"] == 208
    assert res["meta"]["capped"] is True
    assert res["meta"]["completeness"] == "row_capped"
    assert "truncated" in res["meta"]["truncation_note"]


def test_information_schema_columns_fail_open_passthrough_and_readonly_guard(warehouse, monkeypatch):
    quoted = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT column_name FROM "information_schema"."columns"
        WHERE table_name = 'silver_standings'
    """}))
    assert quoted["ok"] is True
    assert quoted["meta"]["catalog_evaluation"] == "declared_columns_sql"
    assert any(row.get("column_name") == "TEAM" for row in quoted["rows"])

    def raise_frame_error():
        raise RuntimeError("synthetic catalog frame failure")

    original_frame = sql_info_schema_mod._declared_columns_frame
    monkeypatch.setattr(sql_info_schema_mod, "_declared_columns_frame", raise_frame_error)
    passthrough = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'silver_standings'
    """}))
    assert passthrough["ok"] is True
    assert passthrough["meta"]["catalog_evaluation"] == "legacy_passthrough"
    assert any(row.get("column_name") == "TEAM" for row in passthrough["rows"])
    monkeypatch.setattr(sql_info_schema_mod, "_declared_columns_frame", original_frame)

    write = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": "DELETE FROM information_schema.columns WHERE table_name = 'silver_standings'"}))
    assert write["ok"] is False
    assert "only SELECT/WITH queries are allowed" in write["error"]

def test_information_schema_columns_result_is_byte_bounded(warehouse, monkeypatch):
    columns = {
        f"probe_{index:03d}": {"type": "VARCHAR", "unit": "", "note": "x" * 1800}
        for index in range(30)
    }

    def fake_schema():
        return ["silver_standings"], {"silver_standings": columns}

    monkeypatch.setattr(sql_info_schema_mod, "_get_warehouse_schema", fake_schema)
    res = asyncio.run(sql_exec_mod.sql_exec.ainvoke({"sql": """
        SELECT table_name, column_name, note
        FROM information_schema.columns
        WHERE table_name = 'silver_standings'
        ORDER BY ordinal_position
    """}))
    assert res["ok"] is True
    assert res["meta"]["bytes_capped"] is True
    assert res["meta"]["completeness"] == "bytes_capped"
    assert res["row_count"] < 30
    assert len(json.dumps(res, default=str)) < 16000
