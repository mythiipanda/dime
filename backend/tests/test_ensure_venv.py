import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ensure_venv.sh"


def _sandbox(tmp_path: Path) -> tuple[Path, Path]:
    backend = tmp_path / "backend"
    (backend / "scripts").mkdir(parents=True)
    shutil.copy(SCRIPT, backend / "scripts" / "ensure_venv.sh")
    (backend / "requirements.txt").write_text("")
    home = tmp_path / "venv-home"
    return backend, home


def _run(backend: Path, home: Path) -> subprocess.CompletedProcess:
    env = dict(os.environ, DIME_VENV_HOME=str(home))
    return subprocess.run(
        ["bash", "scripts/ensure_venv.sh"], cwd=backend, env=env,
        capture_output=True, text=True, timeout=300)


@pytest.mark.skipif(shutil.which("python3") is None, reason="python3 required")
def test_creates_out_of_tree_venv_and_symlink(tmp_path):
    backend, home = _sandbox(tmp_path)
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    link = backend / ".venv"
    assert link.is_symlink()
    assert os.readlink(link) == str(home)
    assert (home / "bin" / "python").exists()


def test_idempotent_on_correct_symlink(tmp_path):
    backend, home = _sandbox(tmp_path)
    assert _run(backend, home).returncode == 0
    marker = home / "bin" / "python"
    assert marker.exists()
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr


def test_heals_broken_symlink(tmp_path):
    backend, home = _sandbox(tmp_path)
    assert _run(backend, home).returncode == 0
    (backend / ".venv").unlink()
    (backend / ".venv").symlink_to("/nonexistent-venv-target")
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    assert os.readlink(backend / ".venv") == str(home)
    assert (backend / ".venv" / "bin" / "python").exists()


def test_foreign_symlink_not_followed_or_copied(tmp_path):
    backend, home = _sandbox(tmp_path)
    foreign = tmp_path / "foreign-venv"
    subprocess.run([sys.executable, "-m", "venv", str(foreign)],
                   check=True, capture_output=True, timeout=300)
    (backend / ".venv").symlink_to(foreign)
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    assert os.readlink(backend / ".venv") == str(home)
    assert (home / "bin" / "python").exists()
    assert foreign.exists()
