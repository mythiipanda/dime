import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest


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


def test_per_call_namespace_isolation(workspace):
    res = shared_mod.run_python.invoke({"code": "secret_var = 123\nout = secret_var"})
    assert res.get("ok") is True
    res = shared_mod.run_python.invoke({"code": "out = secret_var"})
    assert res.get("ok") is False
    assert "secret_var" in str(res.get("error"))


def _warm_worker_call():
    start = time.perf_counter()
    res = shared_mod.run_python.invoke({"code": "out = 1 + 1"})
    elapsed = time.perf_counter() - start
    assert res.get("ok") is True
    assert (res.get("rows") or {}).get("out") == 2
    return elapsed


def _equivalent_subprocess_spawn(workspace):
    from shared.store import DB_PATH

    fd, raw_result_path = tempfile.mkstemp(prefix="dime-py-res-", suffix=".json")
    os.close(fd)
    result_path = Path(raw_result_path)
    try:
        env = shared_mod._clean_subprocess_env(workspace, Path(DB_PATH), result_path)
        start = time.perf_counter()
        proc = subprocess.run(
            [sys.executable, "-B", "-c", shared_mod._BOOTSTRAP_SCRIPT],
            input=json.dumps({"code": "out = 1 + 1", "result_path": str(result_path)}) + "\n",
            cwd=str(workspace),
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        elapsed = time.perf_counter() - start
        assert proc.returncode == 0
        payload = json.loads(result_path.read_text(encoding="utf-8"))
        assert payload.get("ok") is True
        assert payload.get("out_val") == 2
        return elapsed
    finally:
        result_path.unlink(missing_ok=True)


def test_warm_worker_calls_never_respawn_the_process(workspace):
    res = shared_mod.run_python.invoke({"code": "out = 1"})
    assert res.get("ok") is True
    key = (str(workspace), str(shared_mod_run_python_db()))
    worker = shared_mod._workers.get(key)
    assert worker is not None
    pid = worker.proc.pid
    payloads = [
        "out = 2 + 2",
        "print('stdout-probe')\nout = 'text'",
        "out = [1, 2, 3]",
        "out = 1/0",
        "out = {'nested': True}",
        "out = sum(range(100))",
        "out = 1/0",
        "out = 'after-errors'",
    ]
    for index, code in enumerate(payloads):
        shared_mod.run_python.invoke({"code": code})
        current = shared_mod._workers.get(key)
        assert current is not None and current.proc.pid == pid, (
            f"call {index} respawned the worker process (pid {pid} -> "
            f"{current.proc.pid if current else 'missing'}) — per-call subprocess spawns are the "
            "wall-clock cost the persistent worker exists to eliminate"
        )
    res = shared_mod.run_python.invoke({"code": "out = 'still-warm'"})
    assert res.get("ok") is True
    assert (res.get("rows") or {}).get("out") == "still-warm"


@pytest.mark.skipif(
    os.environ.get("DIME_PERF_BENCH") != "1",
    reason="wall-clock benchmark — opt into the perf lane with DIME_PERF_BENCH=1; excluded from the correctness shard because timing ratios are not stable under load",
)
def test_worker_is_much_faster_than_subprocess_spawn(workspace):
    res = shared_mod.run_python.invoke({"code": "out = 1"})
    assert res.get("ok") is True
    pairs = []
    for index in range(7):
        if index % 2 == 0:
            warm = _warm_worker_call()
            spawn = _equivalent_subprocess_spawn(workspace)
        else:
            spawn = _equivalent_subprocess_spawn(workspace)
            warm = _warm_worker_call()
        pairs.append((warm, spawn))
    ratios = [spawn / warm for warm, spawn in pairs]
    median_ratio = statistics.median(ratios)
    warm_median = statistics.median(warm for warm, _ in pairs)
    spawn_median = statistics.median(spawn for _, spawn in pairs)
    assert median_ratio >= 2.0, (
        "warm worker calls are not much faster than equivalent subprocess spawns: "
        f"median paired speedup {median_ratio:.2f}x, warm median {warm_median * 1000:.0f}ms, "
        f"spawn median {spawn_median * 1000:.0f}ms — process reuse benefit missing"
    )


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
