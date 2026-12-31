import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import duckdb
import pytest

from shared import store
from shared.tools import python_sandbox
from shared.tools.shared import run_python


@pytest.fixture()
def sandboxed_workspace(tmp_path, monkeypatch):
    db_file = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(db_file))
    con.execute("CREATE TABLE silver_probe (x INTEGER)")
    con.execute("INSERT INTO silver_probe VALUES (2), (4)")
    con.close()
    monkeypatch.setattr(store, "DB_PATH", db_file)
    workspace = tmp_path / "workspace"
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(workspace))
    monkeypatch.delenv("DIME_PY_PERSIST_NS", raising=False)
    return workspace, db_file


def test_default_mode_is_auto_and_missing_bwrap_degrades_open(monkeypatch):
    monkeypatch.delenv("DIME_PY_SANDBOX", raising=False)
    monkeypatch.setattr(python_sandbox.shutil, "which", lambda name: None)
    config = python_sandbox.sandbox_config()
    assert config == {
        "requested": "auto",
        "backend": "unconfined",
        "bwrap_available": False,
        "ok": True,
        "error": None,
    }


def test_required_missing_bwrap_fails_closed_before_execution(sandboxed_workspace, monkeypatch):
    workspace, _db = sandboxed_workspace
    monkeypatch.setenv("DIME_PY_SANDBOX", "required")
    monkeypatch.setattr(python_sandbox.shutil, "which", lambda name: None)
    res = run_python.invoke({"code": "open('must-not-exist', 'w').write('bad')\nout = 1"})
    assert res["ok"] is False
    assert res["error"] == (
        "run_python sandbox mode is required but bubblewrap (bwrap) "
        "is unavailable on this host"
    )
    assert res["recovery_hint"] == (
        "Install bubblewrap on the host, or explicitly set "
        "DIME_PY_SANDBOX=auto to degrade to unconfined execution or "
        "DIME_PY_SANDBOX=off to disable sandboxing."
    )
    assert res["meta"]["python_sandbox"] == {
        "requested": "required",
        "backend": "rejected",
        "bwrap_available": False,
    }
    assert not (workspace / "must-not-exist").exists()


@pytest.mark.parametrize("persistent", [False, True])
def test_runner_unavailable_after_probe_never_falls_back_to_direct_python(
        sandboxed_workspace, monkeypatch, tmp_path, persistent):
    if not persistent:
        monkeypatch.delenv("DIME_THREAD_WORKSPACE")
    monkeypatch.setenv("DIME_PY_SANDBOX", "required")
    runner = str(tmp_path / "missing-bwrap")
    lookups = iter([runner, None])
    monkeypatch.setattr(python_sandbox.shutil, "which", lambda name: next(lookups))
    commands = []
    start = subprocess.Popen

    def record_start(command, *args, **kwargs):
        commands.append(command[0])
        assert command[0] == runner
        return start(command, *args, **kwargs)

    monkeypatch.setattr(subprocess, "Popen", record_start)
    res = run_python.invoke({"code": "out = 1"})
    assert commands == [runner]
    assert res["ok"] is False
    assert res["meta"]["python_sandbox"]["backend"] == "rejected"
    assert "bubblewrap" in res["error"]


def test_invalid_mode_fails_closed_with_exact_contract(sandboxed_workspace, monkeypatch):
    for invalid in ("sometimes", ""):
        monkeypatch.setenv("DIME_PY_SANDBOX", invalid)
        res = run_python.invoke({"code": "out = 1"})
        assert res["ok"] is False
        assert res["error"] == (
            f"invalid DIME_PY_SANDBOX {invalid!r}; expected exactly one of: "
            "auto, required, off"
        )
        assert res["meta"]["python_sandbox"]["backend"] == "rejected"


def test_auto_fallback_is_explicit_in_result_metadata(sandboxed_workspace, monkeypatch):
    monkeypatch.delenv("DIME_PY_SANDBOX", raising=False)
    monkeypatch.setattr(python_sandbox.shutil, "which", lambda name: None)
    res = run_python.invoke({"code": "out = 6 * 7"})
    assert res["ok"] is True
    assert res["rows"]["out"] == 42
    assert res["meta"]["python_sandbox"] == {
        "requested": "auto",
        "backend": "unconfined",
        "bwrap_available": False,
    }


def test_off_mode_is_explicit_in_result_metadata(sandboxed_workspace, monkeypatch):
    monkeypatch.setenv("DIME_PY_SANDBOX", "off")
    res = run_python.invoke({"code": "out = len(con.execute('select * from silver_probe').fetchall())"})
    assert res["ok"] is True
    assert res["rows"]["out"] == 2
    assert res["meta"]["python_sandbox"]["requested"] == "off"
    assert res["meta"]["python_sandbox"]["backend"] == "unconfined"


def test_bwrap_command_is_exactly_ordered_and_isolated(tmp_path, monkeypatch):
    workspace = tmp_path / "job workspace"
    workspace.mkdir()
    db = tmp_path / "warehouse.duckdb"
    db.write_bytes(b"warehouse")
    monkeypatch.setattr(python_sandbox.shutil, "which", lambda name: "/usr/bin/bwrap")
    env = {"Z_LAST": "z", "DIME_WAREHOUSE": str(db), "HOME": str(workspace)}
    cmd = python_sandbox.python_command(
        "/opt/python",
        "print('bootstrap')",
        workspace,
        db,
        env,
        python_sandbox.sandbox_config({"DIME_PY_SANDBOX": "required"}),
    )
    prefix = [
        "/usr/bin/bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--cap-drop", "ALL",
        "--uid", "65534",
        "--gid", "65534",
        "--ro-bind", "/", "/",
        "--proc", "/proc",
        "--dev", "/dev",
        "--tmpfs", "/tmp",
        "--bind", str(workspace), str(workspace),
        "--ro-bind", str(db), str(db),
        "--chdir", str(workspace),
        "--clearenv",
    ]
    assert cmd[:len(prefix)] == prefix
    assert cmd[-5:] == ["--", "/opt/python", "-B", "-c", "print('bootstrap')"]
    assert "--share-net" not in cmd
    assert cmd.index("--tmpfs") < cmd.index("--bind") < cmd.index("--chdir")
    setenvs = []
    for index, value in enumerate(cmd):
        if value == "--setenv":
            setenvs.append((cmd[index + 1], cmd[index + 2]))
    assert setenvs == [
        ("DIME_WAREHOUSE", str(db)),
        ("HOME", str(workspace)),
        ("Z_LAST", "z"),
    ]


def memory_limits(megabytes):
    if sys.platform == "darwin":
        import resource
        return list(resource.getrlimit(resource.RLIMIT_AS))
    return [megabytes * 1024 * 1024] * 2


def process_limits():
    import resource
    soft, hard = resource.getrlimit(resource.RLIMIT_NPROC)
    ceiling = soft if sys.platform == "darwin" else hard
    return [4096 if ceiling == resource.RLIM_INFINITY else min(4096, ceiling)] * 2


def test_rlimits_are_applied_with_exact_configured_values(sandboxed_workspace, monkeypatch):
    monkeypatch.setenv("DIME_PY_RLIMIT_CPU_S", "17")
    if sys.platform == "darwin":
        monkeypatch.setenv("DIME_PY_RLIMIT_MEMORY_MB", "3072")
        refusal = run_python.invoke({"code": "out = 'ran'"})
        assert not refusal["ok"]
        assert "cannot enforce DIME_PY_RLIMIT_MEMORY_MB" in refusal["error"]
        monkeypatch.delenv("DIME_PY_RLIMIT_MEMORY_MB")
    else:
        monkeypatch.setenv("DIME_PY_RLIMIT_MEMORY_MB", "3072")
    monkeypatch.setenv("DIME_PY_RLIMIT_FSIZE_MB", "8")
    monkeypatch.setenv("DIME_PY_RLIMIT_NPROC", "4096")
    monkeypatch.setenv("DIME_PY_RLIMIT_NOFILE", "512")
    code = """
import resource
out = {
  "cpu": resource.getrlimit(resource.RLIMIT_CPU),
  "memory": resource.getrlimit(resource.RLIMIT_AS),
  "fsize": resource.getrlimit(resource.RLIMIT_FSIZE),
  "nproc": resource.getrlimit(resource.RLIMIT_NPROC),
  "nofile": resource.getrlimit(resource.RLIMIT_NOFILE),
}
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True
    assert res["rows"]["out"] == {
        "cpu": [17, 17],
        "memory": memory_limits(3072),
        "fsize": [8 * 1024 * 1024, 8 * 1024 * 1024],
        "nproc": process_limits(),
        "nofile": [512, 512],
    }


def test_invalid_rlimit_values_fall_back_to_exact_defaults(sandboxed_workspace, monkeypatch):
    if sys.platform != "darwin":
        monkeypatch.setenv("DIME_PY_RLIMIT_MEMORY_MB", "invalid")
    monkeypatch.setenv("DIME_PY_RLIMIT_FSIZE_MB", "invalid")
    code = """
import resource
out = {
  "cpu": resource.getrlimit(resource.RLIMIT_CPU),
  "memory": resource.getrlimit(resource.RLIMIT_AS),
  "fsize": resource.getrlimit(resource.RLIMIT_FSIZE),
  "nproc": resource.getrlimit(resource.RLIMIT_NPROC),
  "nofile": resource.getrlimit(resource.RLIMIT_NOFILE),
}
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True
    assert res["rows"]["out"] == {
        "cpu": [300, 300],
        "memory": memory_limits(4096),
        "fsize": [256 * 1024 * 1024, 256 * 1024 * 1024],
        "nproc": process_limits(),
        "nofile": [256, 256],
    }


def test_file_size_rlimit_cannot_be_exceeded(sandboxed_workspace, monkeypatch):
    workspace, _db = sandboxed_workspace
    monkeypatch.setenv("DIME_PY_RLIMIT_FSIZE_MB", "1")
    code = """
with open('oversized.bin', 'wb') as handle:
    handle.write(b'x' * (2 * 1024 * 1024))
out = 'escaped'
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is False
    assert res["error_type"] == "OSError"
    assert "File too large" in res["error"]
    target = workspace / "oversized.bin"
    assert not target.exists() or target.stat().st_size <= 1024 * 1024


def test_file_descriptor_rlimit_cannot_be_exceeded(sandboxed_workspace, monkeypatch):
    monkeypatch.setenv("DIME_PY_RLIMIT_NOFILE", "64")
    code = """
handles = []
try:
    for index in range(400):
        handles.append(open(f'fd-probe-{index}', 'w'))
    out = {'escaped': True, 'opened': len(handles)}
except OSError as exc:
    out = {'escaped': False, 'opened': len(handles), 'error_type': type(exc).__name__}
finally:
    for handle in handles:
        try:
            handle.close()
        except Exception:
            pass
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True
    assert res["rows"]["out"]["escaped"] is False
    assert 0 < res["rows"]["out"]["opened"] < 64
    assert res["rows"]["out"]["error_type"] == "OSError"


def test_cpu_rlimit_kills_busy_user_code(sandboxed_workspace, monkeypatch):
    monkeypatch.setenv("DIME_PY_RLIMIT_CPU_S", "1")
    started = time.perf_counter()
    res = run_python.invoke({"code": "while True:\n    pass"})
    elapsed = time.perf_counter() - started
    assert res["ok"] is False
    assert res["error"] == "run_python worker exited before completing the call"
    assert 0.5 <= elapsed < 10


def test_warehouse_environment_is_not_visible_to_user_code(sandboxed_workspace):
    res = run_python.invoke({"code": "import os\nout = {'warehouse_env': 'DIME_WAREHOUSE' in os.environ}"})
    assert res["ok"] is True
    assert res["rows"]["out"] == {"warehouse_env": False}


def test_child_environment_is_exactly_the_explicit_allowlist(sandboxed_workspace, monkeypatch):
    for key in (
        "SystemRoot", "WINDIR", "LC_ALL", "PYTHONPATH", "PYTHONNOUSERSITE",
        "CONDA_PREFIX", "SSL_CERT_FILE", "SSL_CERT_DIR", "DIME_PY_PERSIST_NS",
        "DIME_PY_NS_CAP_MB", "DIME_PY_RLIMIT_CPU_S", "DIME_PY_RLIMIT_MEMORY_MB",
        "DIME_PY_RLIMIT_FSIZE_MB", "DIME_PY_RLIMIT_NPROC", "DIME_PY_RLIMIT_NOFILE",
    ):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("LANG", "C")
    monkeypatch.setenv("LC_ALL", "C")
    res = run_python.invoke({"code": "import os\nout = sorted(os.environ)"})
    assert res["ok"] is True
    expected = [
        "DIME_PY_RESULT_PATH",
        "DIME_THREAD_WORKSPACE",
        "HOME",
        "LANG",
        "LC_ALL",
        "MPLBACKEND",
        "OMP_NUM_THREADS",
        "OPENBLAS_NUM_THREADS",
        "PATH",
        "POLARS_MAX_THREADS",
        "PWD",
        "PYTHONDONTWRITEBYTECODE",
        "TEMP",
        "TMP",
        "USERPROFILE",
    ]
    assert res["rows"]["out"] == expected


def test_scientific_analytics_workloads_still_pass(sandboxed_workspace):
    code = """
import duckdb
import pandas as pd
import polars as polars_mod
import scipy.stats as scipy_stats
from sklearn.linear_model import LinearRegression
import statsmodels.api as statsmodels_api
frame = pd.DataFrame({'x': [0.0, 1.0, 2.0], 'y': [1.0, 3.0, 5.0]})
model = LinearRegression().fit(frame[['x']], frame['y'])
sm_fit = statsmodels_api.OLS(frame['y'], statsmodels_api.add_constant(frame[['x']])).fit()
pf = polars_mod.DataFrame({'x': [1, 2]}).sum().row(0)[0]
rows = con.execute('select sum(x) from silver_probe').fetchone()[0]
out = {
    'slope': round(float(model.coef_[0]), 6),
    'intercept': round(float(model.intercept_), 6),
    'normal_pdf': round(float(scipy_stats.norm.pdf(0)), 6),
    'polars_sum': pf,
    'warehouse_sum': rows,
    'pandas_rows': len(frame),
    'duckdb_imported': duckdb.__name__,
    'statsmodels_slope': round(float(sm_fit.params['x']), 6),
}
"""
    res = run_python.invoke({"code": code})
    assert res["ok"] is True, res.get("error")
    assert res["rows"]["out"] == {
        "slope": 2.0,
        "intercept": 1.0,
        "normal_pdf": 0.398942,
        "polars_sum": 3,
        "warehouse_sum": 6,
        "pandas_rows": 3,
        "duckdb_imported": "duckdb",
        "statsmodels_slope": 2.0,
    }


def _bwrap_or_skip():
    path = shutil.which("bwrap")
    if not path:
        pytest.skip("bubblewrap is not installed on this host")
    return path


def _run_bwrap_script(script, workspace, db, bwrap_path):
    cmd = python_sandbox.bwrap_python_command(
        bwrap_path,
        sys.executable,
        script,
        workspace,
        db,
        {"HOME": str(workspace)},
    )
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
    diagnostic = (proc.stderr + proc.stdout).lower()
    if proc.returncode != 0 and ("unshare" in diagnostic or "operation not permitted" in diagnostic and "socket" not in diagnostic):
        pytest.skip(f"bubblewrap is installed but user namespaces are unavailable: {proc.stderr[:200]}")
    return proc


@pytest.fixture()
def bwrap_fixture(tmp_path):
    bwrap_path = _bwrap_or_skip()
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    db = tmp_path / "warehouse.duckdb"
    db.write_bytes(b"warehouse")
    with tempfile.TemporaryDirectory(prefix="dime-bwrap-outside-", dir=str(Path.home())) as outside_dir:
        yield bwrap_path, workspace, Path(outside_dir), db


def test_bwrap_startup_overhead_is_under_500ms(bwrap_fixture):
    bwrap_path, workspace, _outside, db = bwrap_fixture
    started = time.perf_counter()
    proc = _run_bwrap_script("print('ready')", workspace, db, bwrap_path)
    elapsed_ms = (time.perf_counter() - started) * 1000
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == "ready\n"
    assert elapsed_ms < 500


def test_bwrap_run_python_first_startup_is_under_500ms(bwrap_fixture, monkeypatch):
    _bwrap_path, workspace, _outside, db = bwrap_fixture
    db.unlink()
    con = duckdb.connect(str(db))
    con.close()
    monkeypatch.setattr(store, "DB_PATH", db)
    monkeypatch.setenv("DIME_THREAD_WORKSPACE", str(workspace))
    monkeypatch.setenv("DIME_PY_SANDBOX", "required")
    started = time.perf_counter()
    res = run_python.invoke({"code": "out = 1"})
    elapsed_ms = (time.perf_counter() - started) * 1000
    assert res["ok"] is True
    assert res["rows"]["out"] == 1
    assert res["meta"]["python_sandbox"]["backend"] == "bwrap"
    assert elapsed_ms < 500


def test_bwrap_user_is_unprivileged_and_capabilities_are_zero(bwrap_fixture):
    bwrap_path, workspace, _outside, db = bwrap_fixture
    script = """
import json
import os
status = open('/proc/self/status').read().splitlines()
caps = {line.split(':', 1)[0]: line.split(':', 1)[1].strip() for line in status if line.startswith(('CapEff', 'CapBnd'))}
print(json.dumps({'uid': os.getuid(), 'gid': os.getgid(), 'caps': caps}))
"""
    proc = _run_bwrap_script(script, workspace, db, bwrap_path)
    assert proc.returncode == 0, proc.stderr
    import json
    payload = json.loads(proc.stdout)
    assert payload == {
        "uid": 65534,
        "gid": 65534,
        "caps": {"CapEff": "0000000000000000", "CapBnd": "0000000000000000"},
    }


def test_bwrap_workspace_writable_but_root_and_outside_read_only(bwrap_fixture):
    bwrap_path, workspace, outside, db = bwrap_fixture
    script = (
        f"open({str(workspace / 'ok.txt')!r}, 'w').write('yes')\n"
        f"open({str(outside / 'escaped.txt')!r}, 'w').write('no')\n"
    )
    proc = _run_bwrap_script(script, workspace, db, bwrap_path)
    assert proc.returncode != 0
    assert (workspace / "ok.txt").read_text() == "yes"
    assert not (outside / "escaped.txt").exists()


def test_bwrap_warehouse_cannot_be_modified(bwrap_fixture):
    bwrap_path, workspace, _outside, db = bwrap_fixture
    before = db.read_bytes()
    proc = _run_bwrap_script(f"open({str(db)!r}, 'ab').write(b'x')", workspace, db, bwrap_path)
    assert proc.returncode != 0
    assert db.read_bytes() == before


def test_bwrap_network_socket_connect_fails(bwrap_fixture):
    bwrap_path, workspace, _outside, db = bwrap_fixture
    import socket

    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    port = server.getsockname()[1]
    thread = threading.Thread(target=lambda: server.accept()[0].close(), daemon=True)
    thread.start()
    try:
        script = f"import socket\nsocket.create_connection(('127.0.0.1', {port}), timeout=0.5)"
        proc = _run_bwrap_script(script, workspace, db, bwrap_path)
    finally:
        server.close()
    assert proc.returncode != 0
    assert "ConnectionRefusedError" in proc.stderr or "OSError" in proc.stderr


def test_bwrap_dynamic_subprocess_and_ctypes_cannot_escape(bwrap_fixture):
    bwrap_path, workspace, outside, db = bwrap_fixture
    escaped = outside / "escaped.txt"
    subprocess_script = (
        "sp = __import__('subprocess')\n"
        f"try:\n    sp.run(['/bin/sh', '-c', 'echo bad > {escaped}'], check=True)\n"
        "except sp.CalledProcessError:\n    pass\n"
        "else:\n    raise RuntimeError('subprocess escape write succeeded')\n"
    )
    ctypes_script = (
        f"_fd = __import__('ctypes').CDLL(None).open({str(escaped)!r}.encode(), 66, 0o666)\n"
        "if _fd >= 0:\n    raise RuntimeError('ctypes escape open succeeded')\n"
    )
    for module, expression in [("subprocess", subprocess_script), ("ctypes", ctypes_script)]:
        proc = _run_bwrap_script(expression, workspace, db, bwrap_path)
        assert not escaped.exists(), module
        assert proc.returncode == 0, (module, proc.stderr)


def test_bwrap_preexisting_workspace_hardlink_is_removed_before_execution(sandboxed_workspace, monkeypatch):
    workspace, db = sandboxed_workspace
    _bwrap_or_skip()
    monkeypatch.delenv("DIME_PY_SANDBOX", raising=False)
    before = db.read_bytes()
    legacy_link = workspace / "legacy-warehouse-link"
    workspace.mkdir(parents=True, exist_ok=True)
    os.link(db, legacy_link)
    res = run_python.invoke({"code": f"open({str(legacy_link)!r}, 'r+b').write(b'corrupt')"})
    assert res["meta"]["python_sandbox"]["backend"] == "bwrap"
    assert res["ok"] is False
    assert res["error_type"] == "FileNotFoundError"
    assert not legacy_link.exists()
    assert db.read_bytes() == before


def test_bwrap_workspace_cannot_create_new_hardlink_to_warehouse(bwrap_fixture):
    bwrap_path, workspace, _outside, db = bwrap_fixture
    link = workspace / "new-warehouse-link"
    script = (
        "import errno, os\n"
        f"try:\n    os.link({str(db)!r}, {str(link)!r})\n"
        "except OSError as exc:\n"
        "    if exc.errno != errno.EXDEV:\n        raise\n"
        "else:\n    raise RuntimeError('workspace hardlink creation succeeded')\n"
    )
    proc = _run_bwrap_script(script, workspace, db, bwrap_path)
    assert proc.returncode == 0, proc.stderr
    assert not link.exists()
