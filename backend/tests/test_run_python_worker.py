import os
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools import shared as shared_mod


@pytest.fixture()
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(tmp_path))
    monkeypatch.delenv("DIME_PY_PERSIST_NS", raising=False)
    return tmp_path


def test_persistent_worker_reuses_process_across_calls(workspace):
    shared_mod.run_python.invoke({"code": "out = 1"})
    key = (str(workspace), str(shared_mod_run_python_db()))
    worker = shared_mod._workers.get(key)
    assert worker is not None
    pid = worker.proc.pid
    shared_mod.run_python.invoke({"code": "out = 2"})
    shared_mod.run_python.invoke({"code": "out = 3"})
    assert shared_mod._workers[key].proc.pid == pid


def shared_mod_run_python_db():
    from shared.store import DB_PATH
    return str(DB_PATH)


def test_namespace_persists_across_calls_in_worker(workspace):
    res = shared_mod.run_python.invoke({"code": "secret_var = 123\nout = secret_var"})
    assert res.get("ok") is True
    res = shared_mod.run_python.invoke({"code": "out = secret_var + 1"})
    assert res.get("ok") is True
    assert (res.get("rows") or {}).get("out") == 124


def test_worker_is_much_faster_than_subprocess_spawn(workspace):
    shared_mod.run_python.invoke({"code": "out = 1"})
    start = time.time()
    for _ in range(5):
        shared_mod.run_python.invoke({"code": "out = 1 + 1"})
    per_call = (time.time() - start) / 5
    assert per_call < 0.1, f"warm worker call took {per_call * 1000:.0f}ms — process reuse broken"


def test_timeout_kills_worker_and_next_call_respawns(workspace, monkeypatch):
    original = shared_mod._PY_TIMEOUT_S
    shared_mod._PY_TIMEOUT_S = 2.0
    try:
        res = shared_mod.run_python.invoke({"code": "import time\ntime.sleep(30)\nout = 1"})
        assert res.get("ok") is False
        assert "timed out" in str(res.get("error"))
        res = shared_mod.run_python.invoke({"code": "out = 'recovered'"})
        assert res.get("ok") is True
        assert (res.get("rows") or {}).get("out") == "recovered"
    finally:
        shared_mod._PY_TIMEOUT_S = original


def test_error_paths_keep_line_context(workspace):
    res = shared_mod.run_python.invoke({"code": "a = 1\nout = 1/0"})
    assert res.get("ok") is False
    assert "ZeroDivisionError" in str(res.get("error"))


def test_stdout_and_out_capture(workspace):
    res = shared_mod.run_python.invoke({"code": "print('marker-xyz')\nout = 5"})
    assert res.get("ok") is True
    assert "marker-xyz" in str(res.get("stdout") or "")
    assert (res.get("rows") or {}).get("out") == 5
