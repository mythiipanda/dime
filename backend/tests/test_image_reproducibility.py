import re
import sys
from pathlib import Path

import yaml

import dependency_hermeticity

ROOT = Path(__file__).resolve().parents[2]

NODE_DIGEST = "sha256:4a4884e8a44826194dff92ba316264f392056cbe243dcc9fd3551e71cea02b90"
PYTHON_DIGEST = "sha256:ef56ae98435cc40d8a27020b0b32a9941515acd5840f0fba34858bb34dd362d1"
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def dockerfile():
    return (ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")


def workflow():
    return yaml.safe_load((ROOT / ".github" / "workflows" / "build-backend.yml").read_text(encoding="utf-8"))


def lock_text():
    return (ROOT / "backend" / "requirements-lock.txt").read_text(encoding="utf-8")


def requirements_text():
    return (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8")


def test_base_images_pinned_by_digest():
    text = dockerfile()
    assert f"FROM node:22.19.0-bookworm-slim@{NODE_DIGEST} AS analyst-deps" in text
    assert f"FROM python:3.11-slim-bookworm@{PYTHON_DIGEST} AS runtime" in text
    from_lines = [line for line in text.splitlines() if line.startswith("FROM ")]
    assert len(from_lines) == 2
    for line in from_lines:
        assert "@sha256:" in line, f"base image not digest-pinned: {line}"


def test_image_labels_identify_all_inputs():
    text = dockerfile()
    assert 'LABEL org.opencontainers.image.source="https://github.com/mythiipanda/dime"' in text
    assert "LABEL org.opencontainers.image.revision=$DIME_REVISION" in text
    assert "LABEL dime.backend.warehouse-sha256=$DIME_WAREHOUSE_SHA256" in text
    assert f'"node:22.19.0-bookworm-slim@{NODE_DIGEST}"' in text
    assert f'"python:3.11-slim-bookworm@{PYTHON_DIGEST}"' in text
    assert "ARG DIME_WAREHOUSE_SHA256=unknown" in text
    assert "ENV DIME_WAREHOUSE_SHA256=$DIME_WAREHOUSE_SHA256" in text


def test_image_installs_python_dependencies_with_hash_verification():
    text = dockerfile()
    assert "COPY requirements.txt requirements-lock.txt ./" in text
    assert "pip install --no-cache-dir --require-hashes -r requirements-lock.txt" in text
    assert not re.search(r"pip install(?!.*--require-hashes).* -r requirements\.txt", text), (
        "the image must not install unhashed requirements")


def test_requirements_lock_covers_direct_requirements_with_hashes():
    failures, direct, entries = dependency_hermeticity.lock_failures(requirements_text(), lock_text())
    assert failures == []
    assert len(direct) >= 20
    for name in direct:
        assert entries[name]["hashes"], f"{name} has no artifact hashes in the lock"
    for name, entry in entries.items():
        assert entry["hashes"], f"locked dependency {name} must carry sha256 artifact hashes"
        for digest in entry["hashes"]:
            assert SHA256_RE.match(digest)


def test_lock_python_version_matches_dockerfile_runtime():
    assert "--python-version 3.11" in lock_text()
    assert "x86_64-manylinux" in lock_text()


def test_container_smoke_builds_with_revision_and_warehouse_labels():
    steps = workflow()["jobs"]["container-smoke"]["steps"]
    build_steps = [step for step in steps if "docker build" in step.get("run", "")]
    assert len(build_steps) == 1
    build = build_steps[0]["run"]
    assert "--build-arg DIME_REVISION=${{ github.sha }}" in build
    assert "--build-arg DIME_WAREHOUSE_SHA256=$(sha256sum data/warehouse.duckdb" in build
    label_steps = [step for step in steps if "dime.backend.warehouse-sha256" in step.get("run", "")]
    assert len(label_steps) == 1
    verify = label_steps[0]["run"]
    assert "org.opencontainers.image.revision" in verify
    assert 'test "$actual" = "$expected"' in verify


def test_publish_build_passes_warehouse_sha256_build_arg():
    steps = workflow()["jobs"]["build"]["steps"]
    fetch = [step for step in steps if step.get("uses") == "./.github/actions/fetch-warehouse"]
    assert len(fetch) == 1
    assert fetch[0]["id"] == "warehouse"
    push = [step for step in steps if "docker/build-push-action" in step.get("uses", "")]
    assert len(push) == 1
    args = push[0]["with"]["build-args"]
    assert "DIME_REVISION=${{ github.sha }}" in args
    assert "DIME_WAREHOUSE_SHA256=${{ steps.warehouse.outputs.sha256 }}" in args


def test_fetch_warehouse_action_exports_checksum_output():
    action = yaml.safe_load((ROOT / ".github" / "actions" / "fetch-warehouse" / "action.yml").read_text(encoding="utf-8"))
    outputs = action["outputs"]
    assert outputs["sha256"]["value"] == "${{ steps.checksum.outputs.sha256 }}"
    assert not any(step.get("uses", "").startswith("actions/cache") for step in action["runs"]["steps"])


def test_private_image_needs_an_explicit_publish_and_only_that_job_can_push():
    config = workflow()
    build = config["jobs"]["build"]
    assert config["permissions"].get("packages") != "write"
    assert build["permissions"]["packages"] == "write"
    assert "github.event_name == 'workflow_dispatch'" in build["if"]
    assert "inputs.publish_private_image" in build["if"]
    assert "github.event_name == 'push'" not in build["if"]


def test_container_filter_covers_requirements_lock():
    steps = workflow()["jobs"]["changes"]["steps"]
    filter_step = next(step for step in steps if step.get("id") == "f")
    filters = set(yaml.safe_load(filter_step["with"]["filters"])["container"])
    assert "backend/requirements-lock.txt" in filters
    assert "backend/requirements.txt" in filters


def test_deploy_script_deploys_and_rolls_back_by_immutable_digest():
    script = (ROOT / "infra" / "deploy.sh").read_text(encoding="utf-8")
    assert 'IMAGE="$ACR.azurecr.io/$APP@$DIGEST"' in script
    assert "--image \"$IMAGE\"" in script
    assert "sha256:*)" in script
    assert "rollback: az containerapp update" in script
    assert "PREVIOUS_IMAGE" in script
    image_lines = [line for line in script.splitlines() if "--image" in line]
    for line in image_lines:
        assert ":latest" not in line, f"containerapp deploy must not use a mutable tag: {line}"


def test_dependency_hermeticity_self_test_still_proves_detection():
    import subprocess
    result = subprocess.run(
        [sys.executable, str(ROOT / "backend" / "scripts" / "dependency_hermeticity.py"), "--self-test"],
        capture_output=True, text=True)
    assert result.returncode == 0
    assert result.stdout.startswith("PASS")
