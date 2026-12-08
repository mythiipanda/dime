from analyst.tools import core


def test_clean_code_passes():
    assert core._run_python_violations(
        "rows = con.execute('select 1').fetchall()\n"
        "out = len(rows)\n") == []
    assert core._run_python_violations(
        "def f(x):\n    return x * 2\nout = f(3)\n") == []


def test_javascript_markers():
    rules = {v["rule"] for v in core._run_python_violations(
        "const rows = fetchAll('select * from silver_leaders_pts');\n"
        "console.log(rows);\n")}
    assert any("JavaScript" in r for r in rules)
    assert any("fetchAll" in r for r in rules)


def test_duckdb_connect_and_reassign():
    vs = core._run_python_violations(
        "con = duckdb.connect('warehouse.duckdb')\n")
    rules = {v["rule"] for v in vs}
    assert any("duckdb.connect" in r for r in rules)
    assert any("reassign" in r for r in rules)


def test_sqlite_paths_and_dime_analyst():
    vs = core._run_python_violations(
        "import sqlite3\nfrom dime_analyst import tools\n")
    rules = {v["rule"] for v in vs}
    assert any("file paths" in r for r in rules)
    assert any("dime_analyst" in r for r in rules)


def test_top_level_return():
    vs = core._run_python_violations("x = 1\nreturn x\n")
    assert any("top level" in v["rule"] for v in vs)
    assert core._run_python_violations(
        "def f():\n    return 1\nout = f()\n") == []


def test_violations_carry_fix_and_line():
    vs = core._run_python_violations("x = 1\nconsole.log(x)\n")
    assert len(vs) == 1
    assert vs[0]["line"] == 2
    assert "print()" in vs[0]["fix"]
    assert vs[0]["code"]


def test_wrapper_rejects_before_execution():
    wrapped = core.register()["run_python"]
    res = wrapped.invoke({"code": "console.log('hi')\n"})
    assert res["ok"] is False
    assert res["rows"] == []
    assert res["columns"]
    assert res["violations"]
    assert any("print()" in v["fix"] for v in res["violations"])


def test_ast_preflight_catches_dynamic_escape_imports():
    cases = [
        ("__import__('subprocess').run(['id'])\n", 1),
        ("import importlib\nimportlib.import_module('ctypes')\n", 2),
        ("import importlib as il\nil.import_module('multiprocessing')\n", 2),
        ("from importlib import import_module\nimport_module('ctypes')\n", 2),
        ("from importlib import import_module as im\nim('subprocess')\n", 2),
        ("import subprocess\n", 1),
        ("from urllib import request\n", 1),
    ]
    for code, expected_line in cases:
        vs = core._run_python_violations(code)
        matching = [v for v in vs if v["rule"] == "network/process imports are unavailable in the sandbox"]
        assert len(matching) == 1
        assert matching[0]["line"] == expected_line
        assert matching[0]["fix"] == (
            "allowed imports: scipy, statsmodels, sklearn, matplotlib, duckdb, "
            "polars, json, pathlib + stdlib"
        )


def test_ast_preflight_allows_scientific_imports_and_nonconstant_strings():
    code = (
        "import scipy.stats\n"
        "import sklearn.linear_model\n"
        "import statsmodels.api\n"
        "import importlib\n"
        "name = 'subprocess'\n"
        "importlib.import_module(name)\n"
        "out = 1\n"
    )
    assert core._run_python_violations(code) == []


def test_wrapper_rejects_dynamic_escape_import_before_execution():
    wrapped = core.register()["run_python"]
    res = wrapped.invoke({"code": "import importlib\nimportlib.import_module('ctypes')\nout = 1\n"})
    assert res["ok"] is False
    assert res["error"] == "run_python code rejected before execution; fix each violation and resubmit"
    assert len(res["violations"]) == 1
    assert res["violations"][0]["line"] == 2
    assert res["violations"][0]["rule"] == "network/process imports are unavailable in the sandbox"
    assert res["rows"] == []
    assert res["columns"] == ["printed", "out"]
