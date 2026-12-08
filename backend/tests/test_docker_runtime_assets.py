from pathlib import Path


def test_docker_image_includes_analyst_build_inputs_and_runtime_skills():
    dockerfile = (Path(__file__).resolve().parents[1] / "Dockerfile").read_text()
    packaging, runtime = dockerfile.split("FROM python:3.11-slim-bookworm@sha256:ef56ae98435cc40d8a27020b0b32a9941515acd5840f0fba34858bb34dd362d1 AS runtime", 1)
    assert "COPY analyst/*.py analyst/*.ts analyst/tsconfig.json analyst/gen-manifest.mjs ./" in packaging
    assert "COPY analyst/skills ./skills" in packaging
    assert "apt-get install -y --no-install-recommends libstdc++6 bubblewrap" in runtime
    assert "COPY --from=analyst-deps /analyst /srv/analyst" in runtime
