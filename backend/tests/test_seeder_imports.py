import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend"
SEEDERS = sorted(BACKEND.glob("scripts/seed_*.py"))


def _fresh_import(module: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-c", f"import {module}"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=60,
    )


@pytest.mark.parametrize(
    "seeder",
    SEEDERS,
    ids=[p.stem for p in SEEDERS],
)
def test_seeder_imports_in_fresh_interpreter(seeder):
    module = f"scripts.{seeder.stem}"
    result = _fresh_import(module)
    assert result.returncode == 0, f"{module} failed to import fresh:\n{result.stderr[-2000:]}"


@pytest.mark.parametrize(
    "package",
    ["shared.tools", "shared.tools.league", "shared.contracts"],
)
def test_tools_packages_import_in_fresh_interpreter(package):
    result = _fresh_import(package)
    assert result.returncode == 0, f"{package} failed to import fresh:\n{result.stderr[-2000:]}"


def test_contracts_first_import_order():
    result = subprocess.run(
        [sys.executable, "-c", "import shared.contracts; import shared.tools.league"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, f"contracts-first import order failed:\n{result.stderr[-2000:]}"
