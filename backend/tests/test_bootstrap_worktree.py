import os
import stat
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

SCRIPT = os.path.join(os.path.dirname(__file__), '..', '..', 'scripts', 'bootstrap_worktree.sh')


def _make_source_repo(tmp_path):
    repo = tmp_path / "mainrepo"
    repo.mkdir()
    scripts = repo / "scripts"
    scripts.mkdir()
    target_script = os.path.realpath(SCRIPT)
    (scripts / "bootstrap_worktree.sh").write_text(open(target_script).read())
    backend = repo / "backend"
    (backend / "data").mkdir(parents=True)
    (backend / "scripts").mkdir()
    (backend / ".env").write_text("AMD_API_KEY=test\n")
    (backend / "data" / "warehouse-runtime.duckdb").write_bytes(b"x" * 1024)
    (backend / "data" / "warehouse.duckdb").write_bytes(b"y" * 1024)
    (backend / "data" / "state.duckdb").write_bytes(b"z" * 256)
    (backend / "scripts" / "ensure_venv.sh").write_text("#!/usr/bin/env bash\nexit 0\n")
    venv_bin = backend / ".venv" / "bin"
    venv_bin.mkdir(parents=True)
    py = venv_bin / "python"
    py.write_text("#!/usr/bin/env bash\nexit 0\n")
    py.chmod(py.stat().st_mode | stat.S_IXUSR)
    env = dict(os.environ)
    env["HOME"] = str(tmp_path)
    for cmd in (["git", "init", "-q"], ["git", "add", "-A"],
                ["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"],
                ["git", "branch", "-q", "-M", "dev"]):
        subprocess.run(cmd, cwd=repo, check=True, capture_output=True)
    subprocess.run(["git", "update-ref", "refs/remotes/origin/dev", "dev"], cwd=repo, check=True)
    return repo, env


def _run(repo, env, *args):
    return subprocess.run(["bash", str(repo / "scripts" / "bootstrap_worktree.sh"), *args],
                          capture_output=True, text=True, env=env, cwd=repo)


def test_bootstrap_happy_path_copies_env_and_warehouse_as_real_files(tmp_path):
    repo, env = _make_source_repo(tmp_path)
    result = _run(repo, env, "happy", "--skip-npm")
    assert result.returncode == 0, result.stderr
    wt = tmp_path / "dime-happy-wt"
    assert (wt / "backend" / ".env").read_text() == "AMD_API_KEY=test\n"
    warehouse = wt / "backend" / "data" / "warehouse.duckdb"
    assert warehouse.exists() and not warehouse.is_symlink()
    assert warehouse.read_bytes() == b"y" * 1024
    assert (wt / "backend" / ".venv" / "bin" / "python").exists()
    assert "ready:" in result.stdout


def test_bootstrap_refuses_when_target_is_symlink(tmp_path):
    repo, env = _make_source_repo(tmp_path)
    neutral = tmp_path / "neutral"
    neutral.mkdir()
    wt = tmp_path / "dime-evil-wt"
    os.symlink(str(neutral), wt)
    result = _run(repo, env, "evil", "--skip-npm")
    assert result.returncode != 0
    assert "symlink" in result.stderr


def test_bootstrap_refuses_occupied_port(tmp_path):
    repo, env = _make_source_repo(tmp_path)
    import socket
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(1)
    port = sock.getsockname()[1]
    try:
        result = _run(repo, env, "portless", "--skip-npm", "--port", str(port))
        assert result.returncode != 0
        assert "occupied" in result.stderr
    finally:
        sock.close()


def test_bootstrap_requires_name(tmp_path):
    repo, env = _make_source_repo(tmp_path)
    result = _run(repo, env)
    assert result.returncode == 2
