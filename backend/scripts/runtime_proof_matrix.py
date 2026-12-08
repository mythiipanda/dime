import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "build-backend.yml"
BROWSER_RUNNER = ROOT / "frontend" / "e2e" / "run.mjs"
CHAT_SMOKE = ROOT / "frontend" / "e2e" / "tests" / "smoke" / "chat-generative.spec.ts"
CAP_SMOKE = ROOT / "frontend" / "e2e" / "tests" / "smoke" / "cap-fixture.spec.ts"
DOCKERFILE = ROOT / "backend" / "Dockerfile"
ANALYST_PACKAGE = ROOT / "backend" / "analyst" / "package.json"

WORKFLOW_REQUIREMENTS = (
    ("nightly schedule", 'cron: "17 4 * * *"'),
    ("frontend production build", "npm run build"),
    ("browser dependency installation", "npx playwright install --with-deps chromium"),
    ("provider-free smoke execution", "npm run test:browser:smoke"),
    ("nightly regression execution", "npm run test:browser:regression"),
    ("exact Node runtime floor in the browser proof", 'node-version: "22.19.0"'),
    ("full container build", "docker build --progress=plain"),
    ("container boot", "docker run -d"),
    ("container health probe", "/api/health"),
    ("container validation probe", "/api/sql/rerun"),
    ("validation status assertion", '"$status" != 422'),
    ("synthetic container warehouse generation", "build_runtime_proof_warehouse.py --replace"),
)
BROWSER_RUNNER_REQUIREMENTS = (
    ("smoke synthetic warehouse fixture", "python_fixture.py"),
    ("smoke-only synthetic warehouse selection", 'tier === "smoke"'),
    ("backend health wait", "/api/health"),
)
CHAT_REQUIREMENTS = (
    ("narrow viewport matrix", "width: 390"),
    ("light theme matrix", 'theme: "light"'),
    ("dark theme matrix", 'theme: "dark"'),
    ("reduced-motion browser emulation", 'reducedMotion: "reduce"'),
)
CAP_REQUIREMENTS = (
    ("keyboard interaction proof", "page.keyboard.press"),
    ("desktop viewport proof", "width: 1440"),
    ("narrow viewport proof", "320"),
)
DOCKER_REQUIREMENTS = (
    ("exact Node 22.19 runtime image", "node:22.19.0"),
)
ANALYST_REQUIREMENTS = (
    ("analyst Node engine floor", '"node": ">=22.19.0"'),
)


def read(path):
    return path.read_text(encoding="utf-8")


def missing_evidence(text, requirements):
    return [label for label, needle in requirements if needle not in text]


def scan():
    failures = []
    groups = (
        (WORKFLOW, WORKFLOW_REQUIREMENTS),
        (BROWSER_RUNNER, BROWSER_RUNNER_REQUIREMENTS),
        (CHAT_SMOKE, CHAT_REQUIREMENTS),
        (CAP_SMOKE, CAP_REQUIREMENTS),
        (DOCKERFILE, DOCKER_REQUIREMENTS),
        (ANALYST_PACKAGE, ANALYST_REQUIREMENTS),
    )
    for path, requirements in groups:
        try:
            text = read(path)
        except OSError as error:
            failures.append(f"{path.relative_to(ROOT)}: unreadable: {error}")
            continue
        for label in missing_evidence(text, requirements):
            failures.append(f"{path.relative_to(ROOT)}: missing {label}")
    workflow_text = read(WORKFLOW)
    container_section = workflow_text.split("container-smoke:", 1)[-1].split("\n  build:", 1)[0]
    if "--target analyst-deps" in container_section:
        failures.append("container-smoke: still builds only the analyst-deps packaging stage")
    fixture_script = ROOT / "backend" / "scripts" / "build_runtime_proof_warehouse.py"
    if not fixture_script.exists():
        failures.append("backend/scripts/build_runtime_proof_warehouse.py: missing")
    elif "SEASON" not in read(fixture_script) or "silver_team_games" not in read(fixture_script):
        failures.append("backend/scripts/build_runtime_proof_warehouse.py: does not build a synthetic team-game season")
    return failures


def self_test():
    failures = []
    requirements = (("health", "/api/health"), ("validation", "/api/sql/rerun"))
    if missing_evidence("GET /api/health POST /api/sql/rerun", requirements):
        failures.append("present evidence was reported missing")
    missing = missing_evidence("GET /api/health", requirements)
    if missing != ["validation"]:
        failures.append(f"expected validation to be missing, got {missing}")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print("PASS  2 self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    failures = scan()
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} runtime-proof matrix violation(s)")
        return 1
    print("PASS  runtime proof matrix covers frontend, browser, Node 22, container boot, health, and validation")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
