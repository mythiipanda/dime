import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ensure_venv.sh"


def _sandbox(tmp_path: Path) -> tuple[Path, Path]:
    backend = tmp_path / "backend"
    (backend / "scripts").mkdir(parents=True)
    shutil.copy(SCRIPT, backend / "scripts" / "ensure_venv.sh")
    (backend / "requirements.txt").write_text("")
    (backend / "requirements-test.txt").write_text("")
    home = tmp_path / "venv-home"
    return backend, home


def _run(backend: Path, home: Path) -> subprocess.CompletedProcess:
    env = dict(os.environ, DIME_VENV_HOME=str(home))
    return subprocess.run(
        ["bash", "scripts/ensure_venv.sh"], cwd=backend, env=env,
        capture_output=True, text=True, timeout=300)


@pytest.mark.skipif(shutil.which("python3") is None, reason="python3 required")
def test_venv_lifecycle_and_foreign_symlink_handling(tmp_path):
    backend, home = _sandbox(tmp_path)
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    link = backend / ".venv"
    assert link.is_symlink()
    assert os.readlink(link) == str(home)
    assert (home / "bin" / "python").exists()

    result = _run(backend, home)
    assert result.returncode == 0, result.stderr

    link.unlink()
    link.symlink_to("/nonexistent-venv-target")
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    assert os.readlink(link) == str(home)
    assert (link / "bin" / "python").exists()

    foreign = tmp_path / "foreign-venv"
    (foreign / "bin").mkdir(parents=True)
    foreign_python = foreign / "bin" / "python"
    foreign_python.write_text("#!/bin/sh\nexit 0\n")
    foreign_python.chmod(0o755)
    link.unlink()
    link.symlink_to(foreign)
    result = _run(backend, home)
    assert result.returncode == 0, result.stderr
    assert os.readlink(link) == str(home)
    assert (home / "bin" / "python").exists()
    assert foreign.exists()
