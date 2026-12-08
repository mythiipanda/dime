import importlib
import re
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "build-backend.yml"
PINS = ROOT / "backend" / "requirements-test.txt"
ENSURE_VENV = ROOT / "backend" / "scripts" / "ensure_venv.sh"

PINNED_TEST_PACKAGES = ("pytest", "pytest-xdist", "hypothesis")


def _workflow_text() -> str:
    return WORKFLOW.read_text(encoding="utf-8")


def _workflow_jobs() -> dict:
    return yaml.safe_load(_workflow_text())["jobs"]


def test_test_dependencies_pinned_exactly():
    assert PINS.exists(), "backend/requirements-test.txt must pin the test toolchain"
    entries = {}
    for line in PINS.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, sep, version = line.partition("==")
        assert sep, f"test dependency {line!r} must be pinned with =="
        entries[name.lower()] = version
    for package in PINNED_TEST_PACKAGES:
        assert package in entries, f"{package} must be pinned in requirements-test.txt"
        assert re.fullmatch(r"\d+\.\d+\.\d+", entries[package]), (
            f"{package} pin must be an exact released version, got {entries[package]!r}")


def test_workflow_installs_pinned_test_dependencies():
    text = _workflow_text()
    assert "-r backend/requirements-test.txt" in text, (
        "the CI test job must install the pinned test requirements")
    assert not re.search(r"pip install [^\n]*\bpytest hypothesis\b", text), (
        "unpinned pytest/hypothesis installs are forbidden")
    assert not re.search(r"pip install [^\n]*\bpytest pytest-xdist hypothesis\b", text), (
        "unpinned pytest/pytest-xdist/hypothesis installs are forbidden")


def test_ensure_venv_installs_pinned_test_dependencies():
    text = ENSURE_VENV.read_text(encoding="utf-8")
    assert "requirements-test.txt" in text, (
        "ensure_venv.sh must install the pinned test requirements")
    assert not re.search(r'pip install [^|&\n]* pytest( |$)', text), (
        "ensure_venv.sh must not install unpinned pytest")
    assert "xdist" not in text or "requirements-test.txt" in text


def test_workflow_test_dependencies_importable_in_this_environment():
    for package in ("pytest", "xdist", "hypothesis"):
        importlib.import_module(package)


def _property_modules() -> list[Path]:
    out = []
    for path in sorted((ROOT / "backend" / "tests").glob("test_*.py")):
        text = path.read_text(encoding="utf-8")
        if "importorskip(\"hypothesis\")" in text or "importorskip('hypothesis')" in text:
            out.append(path)
        elif re.search(r"^\s*(from hypothesis|import hypothesis)", text, re.M):
            out.append(path)
    return out


def test_property_modules_present_and_collectable():
    modules = _property_modules()
    assert len(modules) >= 13, (
        f"expected at least 13 hypothesis property modules, found {len(modules)}")
    import hypothesis  # noqa: F401
    sys.path.insert(0, str(ROOT / "backend" / "tests"))
    failures = []
    for path in modules:
        try:
            importlib.import_module(path.stem)
        except BaseException as exc:
            failures.append(f"{path.name}: {type(exc).__name__}: {exc}")
    assert not failures, (
        "property modules must import in the test venv; silent hypothesis skips are forbidden:\n"
        + "\n".join(failures))


def test_publish_depends_on_container_smoke():
    jobs = _workflow_jobs()
    build = jobs["build"]
    assert "container-smoke" in build["needs"], (
        "publish must depend on the container smoke job")
    condition = build["if"]
    assert "needs.container-smoke.result == 'success'" in condition, (
        "publish must require container smoke success")


def test_container_smoke_runs_on_publishing_events():
    jobs = _workflow_jobs()
    smoke_condition = jobs["container-smoke"]["if"]
    assert "workflow_dispatch" in smoke_condition
    assert re.search(r"github\.event_name == 'push'[^&]*&& needs\.changes\.outputs\.container == 'true'", smoke_condition), (
        "container smoke must run on the same push events that trigger publish, "
        "or the publish gate deadlocks")


def test_publish_tags_include_immutable_sha():
    text = _workflow_text()
    assert "ghcr.io/mythiipanda/dime-backend:sha-${{ github.sha }}" in text, (
        "publish must tag images with the immutable commit SHA")
    assert re.search(r"dime-backend:\$\{\{ inputs\.image_tag \|\| 'latest' \}\}", text), (
        "the mutable moving tag must remain alongside the SHA tag")


def test_no_unpinned_test_install_in_any_workflow_step():
    for step_line in _workflow_text().splitlines():
        if "pip install" in step_line and "pytest" in step_line:
            assert "requirements-test.txt" in step_line, (
                f"unpinned pytest install in workflow: {step_line.strip()}")
