import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "backend" / "scripts" / "repo_policy.py"

PROBE = """
import sys
sys.path.insert(0, {backend!r})
from analyst.tools import briefing
briefing.register()
import analyst.python_tools  # noqa
leaked = sorted(m for m in sys.modules if m == 'backend' or m.startswith('backend.'))
import json
print(json.dumps(leaked))
"""


def test_host_import_graph_never_creates_backend_prefixed_module_duplicates():
    probe = PROBE.format(backend=str(ROOT / "backend"))
    result = subprocess.run(
        [sys.executable, "-c", probe],
        capture_output=True, text=True, timeout=120, cwd=ROOT)
    assert result.returncode == 0, f"probe failed: {result.stderr[-2000:]}"
    leaked = json.loads(result.stdout.strip().splitlines()[-1])
    assert not leaked, (
        "backend.*-spelled modules in sys.modules are duplicate identities of the "
        f"canonical shared./analyst. modules: {leaked[:8]}")


def test_repo_policy_scans_losing_import_spelling():
    text = SCRIPT.read_text(encoding="utf-8")
    assert "IMPORT_SPELLING" in text
    assert "import_spelling_violations" in text
    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--self-test"],
        capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "import-spelling" not in text or "spelling-backend-shared" in text


def test_repo_policy_passes_on_repo():
    result = subprocess.run(
        [sys.executable, str(SCRIPT)],
        capture_output=True, text=True, timeout=300, cwd=ROOT)
    assert result.returncode == 0, result.stdout + result.stderr


def test_python_tools_inserts_only_the_backend_root():
    source = (ROOT / "backend" / "analyst" / "python_tools.py").read_text(encoding="utf-8")
    inserts = [line for line in source.splitlines() if "sys.path.insert" in line]
    assert len(inserts) == 1, f"python_tools.py must insert exactly one sys.path root: {inserts}"
    assert "parents[1]" in inserts[0], "the sole sys.path root must be the backend directory"


def test_briefing_has_no_dual_spelling_fallback():
    source = (ROOT / "backend" / "analyst" / "tools" / "briefing.py").read_text(encoding="utf-8")
    assert "backend.shared" not in source
    assert "backend.analyst" not in source
