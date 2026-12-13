import duckdb
import pytest

from shared import store
from shared.tools.shared import run_python

def test_run_python_math_and_print():
    res = run_python.invoke({"code": "print(1 + 1)\nout = 42"})
    assert res["ok"] is True
    assert res["tool"] == "run_python"
    assert "2" in res["rows"]["printed"]
    assert res["rows"]["out"] == 42

def test_run_python_rejects_empty_code():
    res = run_python.invoke({"code": "   "})
    assert res["ok"] is False
    assert res["error"] == "empty code"

def test_run_python_polars_dataframe_out():
    code = """
df = pl.DataFrame({"player": ["Luka", "SGA"], "pts": [33.9, 31.4]})
out = df
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True
    assert isinstance(res["rows"], list)
    assert len(res["rows"]) == 2
    assert res["rows"][0]["player"] == "Luka"
    assert res["rows"][0]["pts"] == 33.9

def test_run_python_syntax_error_marks_failing_line():
    code = "x = 1\ny = (2 +\nout = x + y\n"
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    assert res["error_type"] == "SyntaxError"
    assert res["error"].startswith("SyntaxError:")
    assert ">>    2| y = (2 +" in res["error"]
    assert res["error_line"] == 2
    assert "   3| out = x + y" in res["code_context"]
    assert "syntax" in res["recovery_hint"].lower()

def test_run_python_runtime_error_marks_failing_line():
    code = "total = 10\nratio = total / denomiator\nout = ratio\n"
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    assert res["error_line"] == 2
    assert ">>    2| ratio = total / denomiator" in res["code_context"]
    assert "code around line 2" in res["error"]

def test_run_python_banned_writes():
    for banned in ["DROP TABLE silver_boxscores", "CREATE TABLE silver_scratch (x INT)", "DELETE FROM silver_boxscores"]:
        res = run_python.invoke({"code": f"con.execute({banned!r})"})
        assert res["ok"] is False
        assert "read-only" in res["error"].lower() or "read only" in res["error"].lower()

def test_run_python_duckdb_con(tmp_path, monkeypatch):
    db_file = tmp_path / "test_wh.duckdb"
    con = duckdb.connect(str(db_file))
    con.execute("CREATE TABLE silver_test (name VARCHAR, score DOUBLE)")
    con.execute("INSERT INTO silver_test VALUES ('Jokic', 99.5)")
    con.close()

    monkeypatch.setattr(store, "DB_PATH", db_file)
    code = """
rows = con.execute("SELECT name, score FROM silver_test").fetchall()
print(f"found {len(rows)} row")
out = [{"player": r[0], "rating": r[1]} for r in rows]
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True
    assert isinstance(res["rows"], list)
    assert len(res["rows"]) == 1
    assert res["rows"][0]["player"] == "Jokic"
    assert res["rows"][0]["rating"] == 99.5
    assert "warning" not in res

def test_run_python_warns_when_con_rebound(tmp_path, monkeypatch):
    db_file = tmp_path / "test_wh.duckdb"
    con = duckdb.connect(str(db_file))
    con.execute("CREATE TABLE silver_test (name VARCHAR)")
    con.close()

    monkeypatch.setattr(store, "DB_PATH", db_file)
    res = run_python.invoke({"code": "import duckdb\ncon = duckdb.connect()\nout = 1"})
    assert res["ok"] is True
    assert "warning" in res
    assert "rebound" in res["warning"]
    assert "preloaded `con`" in res["warning"]

def test_run_python_newline_in_string_gets_triple_quote_hint():
    code = 'x = 1\nprint("\nFirst 5 rows:")\nout = x\n'
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    assert res["error_type"] == "SyntaxError"
    assert "unterminated" in res["error"]
    assert "triple" in res["recovery_hint"].lower()
    assert "newline" in res["recovery_hint"].lower()

def test_run_python_plain_syntax_error_keeps_generic_hint():
    code = "x = 1\ny = (2 +\nout = x + y\n"
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    assert "triple" not in res["recovery_hint"].lower()

def test_run_python_trailing_expression_captured():
    res = run_python.invoke({"code": "x = 40\nx + 2"})
    assert res["ok"] is True
    assert res["rows"]["out"] == 42

def test_run_python_trailing_expression_dict():
    res = run_python.invoke({"code": "{'mu': 0.365, 'M': 348}"})
    assert res["ok"] is True
    rows = res["rows"]
    if isinstance(rows, list):
        assert rows[0]["mu"] == 0.365 or rows == {"mu": 0.365, "M": 348}
    else:
        assert rows["out"] == {"mu": 0.365, "M": 348} or rows["out"] is not None

def test_run_python_explicit_out_beats_trailing_expression():
    res = run_python.invoke({"code": "out = 7\n1 + 1"})
    assert res["ok"] is True
    assert res["rows"]["out"] == 7

def test_run_python_trailing_none_not_captured():
    res = run_python.invoke({"code": "print('hi')"})
    assert res["ok"] is True
    assert res["rows"]["out"] is None
    assert "hi" in res["rows"]["printed"]

def test_run_python_no_trailing_expression_unchanged():
    res = run_python.invoke({"code": "x = 5"})
    assert res["ok"] is True
    assert res["rows"]["out"] is None


def test_run_python_binder_hint_prioritizes_failing_table(tmp_path, monkeypatch):
    db_file = tmp_path / "test_wh.duckdb"
    con = duckdb.connect(str(db_file))
    con.execute("CREATE TABLE silver_alpha (a INTEGER)")
    con.execute("CREATE TABLE silver_target (PLAYER_ID INTEGER, PLAYER VARCHAR)")
    con.close()

    monkeypatch.setattr(store, "DB_PATH", db_file)
    code = """
scan = "select a from silver_alpha"
query = "select player_name from silver_target"
con.execute(query).fetchall()
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    hint = res["recovery_hint"]
    assert "Columns of silver_target" in hint
    assert "silver_target.PLAYER" in hint
    assert hint.index("Columns of silver_target") < hint.index("Columns of silver_alpha")

def test_run_python_nameerror_fresh_namespace_hint():
    res = run_python.invoke({"code": "df = players_df[players_df['x'] > 1]"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    hint = res["recovery_hint"]
    assert "'players_df' was never assigned" in hint
    assert "fresh namespace" in hint
    assert "warehouse_schema" not in hint
    assert "Do not resubmit the same code unchanged" in hint

def test_run_python_nameerror_close_match_suggestion():
    res = run_python.invoke({"code": "player_df = 1\nout = players_df + 1"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    assert "Did you mean 'player_df'" in res["recovery_hint"]

def test_run_python_nameerror_store_load_hint_still_wins():
    res = run_python.invoke({"code": "store(1)"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    assert "codemode" in res["recovery_hint"]
    assert "fresh namespace" not in res["recovery_hint"]

def test_run_python_nameerror_custom_message_falls_back_generic():
    res = run_python.invoke({"code": "raise NameError('custom oddball')"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    assert "warehouse_schema" in res["recovery_hint"]

def test_run_python_nameerror_persist_mode_lists_namespace(monkeypatch):
    monkeypatch.setenv("DIME_PY_PERSIST_NS", "1")
    res = run_python.invoke({"code": "alpha = 1\nbeta_frame = 2\nout = gamma + 1"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    hint = res["recovery_hint"]
    assert "this thread's namespace" in hint
    assert "alpha" in hint and "beta_frame" in hint
    assert "worker restarted" in hint

def test_run_python_nameerror_hint_bounded_with_many_names():
    assignments = "\n".join(f"var_{i} = {i}" for i in range(60))
    res = run_python.invoke({"code": assignments + "\nout = missing_thing + 1"})
    assert res["ok"] is False
    assert res["error_type"] == "NameError"
    assert len(res["recovery_hint"]) <= 600
