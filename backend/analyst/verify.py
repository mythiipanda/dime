import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

module = Path(__file__).resolve().parent
sys.path.insert(0, str(module.parent))

from shared.duration_telemetry import DurationTelemetry

node = shutil.which("node")
if not node:
    raise SystemExit("Node >=22.19.0 is required")
owned_root = len(sys.argv) < 2
root = Path(sys.argv[1]).resolve() if not owned_root else Path(tempfile.mkdtemp(prefix="dime-pi-proof-"))
root.mkdir(parents=True, exist_ok=True)


def system_root():
    for name in ("SystemRoot", "WINDIR"):
        value = os.environ.get(name)
        if value:
            return value
    return "C:\\Windows" if os.name == "nt" else "/"


def environment(name):
    home = root / name
    for part in ("home", "temp", "cwd"):
        (home / part).mkdir(parents=True, exist_ok=True)
    windows_root = system_root()
    return {"SystemRoot": windows_root, "WINDIR": windows_root,
            "PATH": os.environ.get("PATH", ""),
            "HOME": str(home / "home"), "USERPROFILE": str(home / "home"),
            "TEMP": str(home / "temp"), "TMP": str(home / "temp"),
            "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "POLARS_MAX_THREADS": "1",
            "RETRY_BACKOFF_BASE_MS": "1",
            "NIM_LANE_GATE_MAX_IN_FLIGHT": "0",
            "PI_OFFLINE": "1", "DIME_PI_TEST_ROOT": str(home / "cwd"),
            "DIME_PI_PYTHON": sys.executable,
            "DIME_WAREHOUSE": str(home / "cwd" / "owned.duckdb"),
            "DIME_STATE_DB": str(home / "cwd" / "state.duckdb"),
            "DIME_CONVERSATION_STORE": str(home / "cwd" / "conversations.sqlite"),
            "DIME_PROJECT_STORE": str(home / "cwd" / "projects.sqlite"),
            "DIME_WORKSPACE_STORE": str(home / "cwd" / "workspaces.sqlite"),
            "DIME_PI_SOURCES_DIR": str(home / "cwd" / "sources"),
            "DIME_PI_PRIVATE_DIR": str(home / "cwd" / "private"),
            "PYTHONPATH": str(module.parent),
            "PYTHONDONTWRITEBYTECODE": "1"}


def owned_warehouse(env):
    subprocess.run([sys.executable, "-B", str(module / "python_fixture.py")],
                   cwd=env["DIME_PI_TEST_ROOT"], env=env, check=True)


def node_suite(env, name, *flags):
    code = subprocess.run([node, *flags, str(module / name)],
                          cwd=env["DIME_PI_TEST_ROOT"], env=env).returncode
    if code:
        raise SystemExit(code)


def run():
    telemetry_path = os.environ.get("DIME_DURATION_TELEMETRY")
    if telemetry_path:
        try:
            Path(telemetry_path).unlink(missing_ok=True)
        except OSError as error:
            print(f"duration telemetry reset failed: {error}", file=sys.stderr)
    telemetry = DurationTelemetry(telemetry_path, "analyst-verify")
    npm = shutil.which("npm") or shutil.which("npm.cmd")
    if not npm:
        raise SystemExit("npm is required to build the analyst host before verifying")
    subprocess.run([npm, "run", "build"], cwd=module, check=True)

    env = environment("runtime")
    for source in ("dist/runtime.js", "runtime.test.mjs", "dist/python-tools.js"):
        subprocess.run([node, "--check", str(module / source)],
                       cwd=env["DIME_PI_TEST_ROOT"], env=env, check=True)

    for name, suite in (("runtime", "runtime.test.mjs"), ("policy", "policy.test.mjs"),
                        ("analyst", "analyst.test.mjs"), ("host", "host.test.mjs"),
                        ("submit-answer", "submit-answer.test.mjs"),
                        ("verify-answer", "verify-answer.test.mjs"),
                        ("uvarc-guard", "uvarc-guard.test.mjs"),
                        ("uvarc-stall", "uvarc-stall.test.mjs"),
                        ("nim-guard", "nim-guard.test.mjs"),
                        ("nim-loweff", "nim-loweff.test.mjs"),
                        ("auto-mirror", "auto-mirror.test.mjs"),
                        ("control-loop-props", "control-loop-props.test.mjs"),
                        ("draft-route", "draft-route.test.mjs"),
                        ("generative-props", "generative-props.test.mjs"),
                        ("gzip-json", "gzip-json.test.mjs"),
                        ("http-validation-props", "http-validation-props.test.mjs"),
                        ("retry-classify-props", "retry-classify-props.test.mjs"),
                        ("retry-coord", "retry-coord.test.mjs"),
                        ("sql-rerun-route", "sql-rerun-route.test.mjs"),
                        ("surrender-audit-property", "surrender-audit-property.test.mjs"),
                        ("prompt-map", "prompt-map.test.mjs"),
                        ("view-context", "view-context.test.mjs"),
                        ("construction", "construction.test.mjs"),
                        ("fanout-guard", "fanout-guard.test.mjs"),
                        ("slim-repeat-result", "slim-repeat-result.test.mjs"),
                        ("loadskill-idem", "loadskill-idem.test.mjs"),
                        ("schema-hint-slim", "schema-hint-slim.test.mjs"),
                        ("cache-stability", "cache-stability.test.mjs"),
                        ("cap-steer-text", "cap-steer-text.test.mjs"),
                        ("compile-link-funnel", "compile-link-funnel.test.mjs"),
                        ("failure-kind", "failure-kind.test.mjs"),
                        ("run-lifecycle", "run-lifecycle.test.mjs"),
                        ("inventory-boot", "inventory-boot.test.mjs"),
                        ("narrated-submit", "narrated-submit.test.mjs"),
                        ("retry-schedule", "retry-schedule.test.mjs"),
                        ("sqlctx-slim", "sqlctx-slim.test.mjs")):
        with telemetry.measure("test_file", "analyst-verify", suite):
            env = environment(name)
            if name in {"runtime", "analyst", "host"}:
                owned_warehouse(env)
            node_suite(env, suite, "--test")

    for name, suite in (("object-store", "object-store.test.mjs"),
                        ("object-store-property", "object-store.property.test.mjs"),
                        ("compile-tool", "compile-tool.test.mjs"),
                        ("auto-compile", "auto-compile.test.mjs"),
                        ("boards-routes", "boards-route.test.mjs"),
                        ("objects-routes", "objects-route.test.mjs"),
                        ("route-table", "route-table.test.mjs"),
                        ("cap-projection-route", "cap-projection-route.test.mjs")):
        with telemetry.measure("test_file", "analyst-verify", suite):
            node_suite(environment(name), suite, "--test")

    with telemetry.measure("test_file", "analyst-verify", "persistence.test.mjs"):
        env = environment("persistence")
        subprocess.run([sys.executable, "-B", str(module / "persistence_fixture.py"), "prepare"],
                       cwd=env["DIME_PI_TEST_ROOT"], env=env, check=True)
        node_suite(env, "persistence.test.mjs")
        subprocess.run([sys.executable, "-B", str(module / "persistence_fixture.py"), "verify"],
                       cwd=env["DIME_PI_TEST_ROOT"], env=env, check=True)


try:
    run()
except BaseException:
    if owned_root:
        print(f"analyst run failed; temp root kept for diagnosis: {root}", file=sys.stderr)
    raise
if owned_root:
    shutil.rmtree(root, ignore_errors=True)
    if root.exists():
        print(f"analyst run finished; temp root not removed: {root}", file=sys.stderr)
