import re
import shutil
import sys
import tempfile
from pathlib import Path

import yaml

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
TIERS = {"replay", "integration", "regression", "live"}
PLATFORM_SUFFIX = re.compile(r"-chromium-(win32|linux|darwin)\.png$")


def read(path):
    return path.read_text(encoding="utf-8")


def relative(root, path):
    return path.relative_to(root).as_posix()


def workflow_path(root):
    return root / ".github" / "workflows" / "build-backend.yml"


def load_workflow(root):
    path = workflow_path(root)
    data = yaml.safe_load(read(path))
    if not isinstance(data, dict):
        raise ValueError("workflow root is not a mapping")
    return data


def events_for(data):
    return data.get("on", data.get(True, {}))


def job(data, name):
    value = data.get("jobs", {}).get(name)
    return value if isinstance(value, dict) else {}


def needs_list(value):
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [str(item) for item in value]
    return []


def step_runs(value):
    return [str(step.get("run", "")) for step in value.get("steps", []) if isinstance(step, dict)]


def step_uses(value):
    return [str(step.get("uses", "")) for step in value.get("steps", []) if isinstance(step, dict)]


def job_has_command(value, command):
    return any(command in run for run in step_runs(value))


def workflow_failures(root):
    failures = []
    try:
        data = load_workflow(root)
    except (OSError, ValueError, yaml.YAMLError) as error:
        return [f".github/workflows/build-backend.yml: unreadable or invalid YAML: {error}"]
    events = events_for(data)
    if not isinstance(events, dict):
        failures.append("workflow events: trigger mapping is missing")
        events = {}
    schedules = events.get("schedule", [])
    if not any(isinstance(item, dict) and item.get("cron") == "17 4 * * *" for item in schedules if isinstance(item, dict)):
        failures.append("workflow events: nightly schedule cron changed or is missing")
    if "pull_request" not in events:
        failures.append("workflow events: pull_request trigger is missing")
    push = events.get("push", {})
    if not isinstance(push, dict) or "dev" not in push.get("branches", []):
        failures.append("workflow events: push trigger no longer targets dev")
    jobs = data.get("jobs", {})
    required = {"changes", "test", "frontend", "browser-replay", "browser-integration", "browser-regression", "analyst", "container-smoke", "build"}
    for name in sorted(required - set(jobs)):
        failures.append(f"workflow jobs: missing {name}")
    replay = job(data, "browser-replay")
    integration = job(data, "browser-integration")
    regression = job(data, "browser-regression")
    for name, value, command, maximum in (
        ("browser-replay", replay, "npm run test:browser:replay", 12),
        ("browser-integration", integration, "npm run test:browser:integration", 15),
        ("browser-regression", regression, "npm run test:browser:regression", 30),
    ):
        if "changes" not in needs_list(value.get("needs")):
            failures.append(f"{name}: does not depend on changes")
        if not job_has_command(value, command):
            failures.append(f"{name}: missing {command}")
        timeout = value.get("timeout-minutes")
        if not isinstance(timeout, int) or timeout > maximum:
            failures.append(f"{name}: timeout exceeds the {maximum} minute tier budget")
        uses = "\n".join(step_uses(value))
        node_steps = [step for step in value.get("steps", []) if isinstance(step, dict) and step.get("uses") == "actions/setup-node@v4"]
        if not any(str(step.get("with", {}).get("node-version")) == "22.19.0" for step in node_steps):
            failures.append(f"{name}: exact Node 22.19.0 runtime floor is missing")
        if name != "browser-regression" and "fetch-warehouse" in uses:
            failures.append(f"{name}: pull-request tier must not download the warehouse")
    if str(regression.get("if", "")).strip() != "github.event_name == 'schedule'":
        failures.append("browser-regression: warehouse-backed regression is not nightly-only")
    if not any("fetch-warehouse" in use for use in step_uses(regression)):
        failures.append("browser-regression: warehouse fetch is missing")
    replay_if = str(replay.get("if", ""))
    integration_if = str(integration.get("if", ""))
    for label, condition in (("browser-replay", replay_if), ("browser-integration", integration_if)):
        if "pull_request" not in condition or "workflow_dispatch" not in condition:
            failures.append(f"{label}: pull-request or dispatch gating is missing")
        if "schedule" in condition:
            failures.append(f"{label}: fast pull-request tier also runs in the nightly lane")
    build = job(data, "build")
    build_needs = set(needs_list(build.get("needs")))
    for name in ("test", "analyst", "container-smoke", "browser-replay", "browser-integration", "browser-regression"):
        if name not in build_needs:
            failures.append(f"build publish gating: missing dependency on {name}")
        if f"needs.{name}.result" not in str(build.get("if", "")):
            failures.append(f"build publish gating: missing result gate for {name}")
    push_steps = [step for step in build.get("steps", []) if isinstance(step, dict) and step.get("uses") == "docker/build-push-action@v6"]
    if not any(step.get("with", {}).get("push") is True for step in push_steps):
        failures.append("build publish gating: Docker publish step is missing or disabled")
    return failures


def spec_files(root):
    tests = root / "frontend" / "e2e" / "tests"
    if not tests.exists():
        return []
    return sorted(tests.rglob("*.spec.ts"))


def ownership_failures(root):
    failures = []
    names = {}
    for path in spec_files(root):
        rel = relative(root / "frontend" / "e2e" / "tests", path)
        parts = Path(rel).parts
        owner = parts[0] if len(parts) > 1 and parts[0] in TIERS else None
        if owner is None:
            failures.append(f"frontend/e2e/tests/{rel}: spec has no exactly-one tier owner")
            continue
        names.setdefault(path.name, set()).add(owner)
    for name, owners in sorted(names.items()):
        if len(owners) != 1:
            failures.append(f"frontend/e2e/tests: {name} is owned by multiple tiers: {', '.join(sorted(owners))}")
    return failures


def runner_tier_paths(runner, tier):
    pattern = re.compile(r'if \(tier === "' + re.escape(tier) + r'"(?: \|\| tier === "smoke")?\) return \[(.*?)\];')
    match = pattern.search(runner)
    if not match:
        return None
    return set(re.findall(r'"(e2e/tests/[^"]+)"', match.group(1)))


def runner_failures(root):
    failures = []
    try:
        runner = read(root / "frontend" / "e2e" / "run.mjs")
    except OSError as error:
        return [f"frontend/e2e/run.mjs: unreadable: {error}"]
    expected_paths = {
        "integration": {"e2e/tests/integration"},
        "regression": {"e2e/tests/replay", "e2e/tests/integration", "e2e/tests/regression"},
        "live": {"e2e/tests/replay", "e2e/tests/integration", "e2e/tests/regression", "e2e/tests/live"},
    }
    for tier, expected in expected_paths.items():
        actual = runner_tier_paths(runner, tier)
        if actual != expected:
            failures.append(f"frontend/e2e/run.mjs: {tier} tier owns {sorted(actual or [])}, expected {sorted(expected)}")
    expectations = (
        ("synthetic integration warehouse fixture", "python_fixture.py"),
        ("integration-only synthetic warehouse selection", 'tier === "integration" || tier === "smoke"'),
        ("backend health wait", "/api/health"),
    )
    for label, needle in expectations:
        if needle not in runner:
            failures.append(f"frontend/e2e/run.mjs: missing {label}")
    try:
        replay = read(root / "frontend" / "e2e" / "replay-ci.mjs")
    except OSError as error:
        failures.append(f"frontend/e2e/replay-ci.mjs: unreadable: {error}")
        return failures
    if '"e2e/tests/replay"' not in replay:
        failures.append("frontend/e2e/replay-ci.mjs: does not own the replay spec directory")
    for forbidden in ("host.js", "python_fixture.py", "warehouse.duckdb"):
        if forbidden in replay:
            failures.append(f"frontend/e2e/replay-ci.mjs: provider-free tier boots backend asset {forbidden}")
    return failures


def package_failures(root):
    failures = []
    try:
        text = read(root / "frontend" / "package.json")
    except OSError as error:
        return [f"frontend/package.json: unreadable: {error}"]
    expectations = (
        ("replay script", '"test:browser:replay": "node e2e/replay-ci.mjs"'),
        ("integration script", '"test:browser:integration": "node e2e/run.mjs integration"'),
        ("regression script", '"test:browser:regression": "node e2e/run.mjs regression"'),
    )
    for label, needle in expectations:
        if needle not in text:
            failures.append(f"frontend/package.json: missing {label}")
    return failures


def snapshot_directories(root):
    tests = root / "frontend" / "e2e" / "tests"
    if not tests.exists():
        return []
    return sorted(path for path in tests.rglob("*.spec.ts-snapshots") if path.is_dir())


def snapshot_stem(name):
    match = PLATFORM_SUFFIX.search(name)
    if not match:
        return None, None
    return name[:match.start()] + ".png", match.group(1)


def simplify_screenshot_patterns(text):
    patterns = []
    for match in re.finditer(r"toHaveScreenshot\(\s*([`'\"])(.*?)\1\s*\)", text, re.DOTALL):
        raw = match.group(2)
        raw = re.sub(r"\$\{[^}]+\}", "*", raw)
        patterns.append(raw)
    return patterns


def wildcard_match(pattern, value):
    expression = "^" + re.escape(pattern).replace(r"\*", r"[^/]+") + "$"
    return re.match(expression, value) is not None


def screenshot_failures(root, workflow_data):
    failures = []
    tests = root / "frontend" / "e2e" / "tests"
    replay_env = job(workflow_data, "browser-replay").get("env", {})
    replay_skips = str(replay_env.get("DIME_BROWSER_SKIP_SCREENSHOTS", "")) == "1"
    baselines = {}
    for directory in snapshot_directories(root):
        spec_name = directory.name[: -len("-snapshots")]
        spec = directory.parent / spec_name
        if not spec.exists():
            failures.append(f"{relative(root, directory)}: snapshot directory has no owning spec")
            continue
        rel_spec = relative(tests, spec)
        tier = Path(rel_spec).parts[0] if Path(rel_spec).parts else ""
        if tier != "replay":
            failures.append(f"{relative(root, directory)}: screenshot oracle outside the replay tier")
        for file in sorted(directory.glob("*.png")):
            stem, platform = snapshot_stem(file.name)
            if stem is None:
                failures.append(f"{relative(root, file)}: baseline lacks an explicit chromium platform suffix")
                continue
            baselines.setdefault((directory, stem), set()).add(platform)
    for (directory, stem), platforms in sorted(baselines.items(), key=lambda item: str(item[0])):
        if not replay_skips and "linux" not in platforms:
            failures.append(f"{relative(root, directory)}/{stem}: Linux CI has no checked-in oracle")
        if "win32" in platforms and "linux" not in platforms:
            failures.append(f"{relative(root, directory)}/{stem}: win32 baseline lacks Linux platform compatibility")
        if "linux" in platforms and "win32" not in platforms:
            failures.append(f"{relative(root, directory)}/{stem}: Linux baseline lacks win32 platform compatibility")
    for spec in spec_files(root):
        rel_spec = relative(tests, spec)
        tier = Path(rel_spec).parts[0] if Path(rel_spec).parts else ""
        if tier != "replay":
            continue
        text = read(spec)
        patterns = simplify_screenshot_patterns(text)
        directory = spec.parent / f"{spec.name}-snapshots"
        stems = {stem for location, stem in baselines if location == directory}
        for pattern in patterns:
            if not any(wildcard_match(pattern, stem) for stem in stems):
                failures.append(f"{relative(root, spec)}: screenshot assertion {pattern} has no checked-in baseline")
        if directory.exists():
            for stem in stems:
                if patterns and not any(wildcard_match(pattern, stem) for pattern in patterns):
                    failures.append(f"{relative(root, directory)}/{stem}: orphan screenshot baseline")
    return failures


def runtime_asset_failures(root):
    failures = []
    groups = (
        (root / "backend" / "Dockerfile", (("exact Node 22.19 runtime image", "node:22.19.0"),)),
        (root / "backend" / "analyst" / "package.json", (("analyst Node engine floor", '"node": ">=22.19.0"'),)),
    )
    for path, requirements in groups:
        try:
            text = read(path)
        except OSError as error:
            failures.append(f"{relative(root, path)}: unreadable: {error}")
            continue
        for label, needle in requirements:
            if needle not in text:
                failures.append(f"{relative(root, path)}: missing {label}")
    fixture_script = root / "backend" / "scripts" / "build_runtime_proof_warehouse.py"
    if not fixture_script.exists():
        failures.append("backend/scripts/build_runtime_proof_warehouse.py: missing")
    else:
        text = read(fixture_script)
        if "SEASON" not in text or "silver_team_games" not in text:
            failures.append("backend/scripts/build_runtime_proof_warehouse.py: does not build a synthetic team-game season")
    try:
        workflow_text = read(workflow_path(root))
    except OSError:
        workflow_text = ""
    container_section = workflow_text.split("container-smoke:", 1)[-1].split("\n  build:", 1)[0]
    for label, needle in (
        ("full container build", "docker build --progress=plain"),
        ("container boot", "docker run -d"),
        ("container health probe", "/api/health"),
        ("container validation probe", "/api/sql/rerun"),
        ("validation status assertion", '"$status" != 422'),
        ("synthetic container warehouse generation", "build_runtime_proof_warehouse.py --replace"),
    ):
        if needle not in container_section:
            failures.append(f"container-smoke: missing {label}")
    if "--target analyst-deps" in container_section:
        failures.append("container-smoke: still builds only the analyst-deps packaging stage")
    return failures


def scan(root=ROOT):
    root = Path(root)
    failures = []
    failures.extend(workflow_failures(root))
    failures.extend(ownership_failures(root))
    failures.extend(runner_failures(root))
    failures.extend(package_failures(root))
    try:
        workflow_data = load_workflow(root)
    except (OSError, ValueError, yaml.YAMLError):
        workflow_data = {}
    failures.extend(screenshot_failures(root, workflow_data))
    failures.extend(runtime_asset_failures(root))
    return failures


def copy_proof_tree(source, target):
    files = (
        ".github/workflows/build-backend.yml",
        "frontend/e2e/run.mjs",
        "frontend/e2e/replay-ci.mjs",
        "frontend/package.json",
        "backend/Dockerfile",
        "backend/analyst/package.json",
        "backend/scripts/build_runtime_proof_warehouse.py",
    )
    for name in files:
        destination = target / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source / name, destination)
    shutil.copytree(source / "frontend" / "e2e" / "tests", target / "frontend" / "e2e" / "tests")


def mutation_failures():
    failures = []
    with tempfile.TemporaryDirectory() as temporary:
        fixture = Path(temporary) / "repo"
        fixture.mkdir()
        copy_proof_tree(ROOT, fixture)
        if scan(fixture):
            failures.append("unmutated runtime-proof fixture was rejected")
        linux = sorted((fixture / "frontend" / "e2e" / "tests").rglob("*-chromium-linux.png"))
        if linux:
            victim = linux[0]
            victim.unlink()
            if not scan(fixture):
                failures.append("baseline disappearance mutation passed")
            shutil.copy2(ROOT / victim.relative_to(fixture), victim)
        owned = fixture / "frontend" / "e2e" / "tests" / "replay" / "lineup-workflow.spec.ts"
        displaced = fixture / "frontend" / "e2e" / "tests" / "lineup-workflow.spec.ts"
        shutil.copy2(owned, displaced)
        owned.unlink()
        if not scan(fixture):
            failures.append("spec losing tier ownership mutation passed")
        displaced.unlink()
        shutil.copy2(ROOT / "frontend" / "e2e" / "tests" / "replay" / "lineup-workflow.spec.ts", owned)
        runner_path = fixture / "frontend" / "e2e" / "run.mjs"
        runner_original = read(runner_path)
        runner_path.write_text(runner_original.replace('if (tier === "integration" || tier === "smoke") return ["e2e/tests/integration"];', 'if (tier === "integration" || tier === "smoke") return [];'), encoding="utf-8")
        if not scan(fixture):
            failures.append("runner tier-ownership removal mutation passed")
        runner_path.write_text(runner_original, encoding="utf-8")
        path = fixture / ".github" / "workflows" / "build-backend.yml"
        original = read(path)
        mutated = original.replace('cron: "17 4 * * *"', 'cron: "18 4 * * *"')
        path.write_text(mutated, encoding="utf-8")
        if not scan(fixture):
            failures.append("workflow event mutation passed")
        path.write_text(original, encoding="utf-8")
        mutated = original.replace(", browser-replay, browser-integration, browser-regression]", "]")
        mutated = re.sub(r" && \(needs\.browser-(?:replay|integration|regression)\.result == 'success' \|\| needs\.browser-(?:replay|integration|regression)\.result == 'skipped'\)", "", mutated)
        path.write_text(mutated, encoding="utf-8")
        if not scan(fixture):
            failures.append("publish-gating removal mutation passed")
    return failures


def self_test():
    failures = mutation_failures()
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print("PASS  5 runtime-proof mutation case(s)")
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
    print("PASS  runtime proof matrix covers workflow events, browser tier ownership, Linux oracles, publish gating, Node 22, container boot, health, and validation")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
