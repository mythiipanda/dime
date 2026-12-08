import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
ANALYST = ROOT / "backend/analyst"
BEHAVIORAL_SUITE = ANALYST / "test/zeroev-giveup-suppression.test.mjs"


@pytest.mark.skipif(shutil.which("node") is None, reason="node runtime unavailable in this shard — the suite runs in the analyst CI job")
@pytest.mark.skipif(not (ANALYST / "dist/pi-execution.js").exists(), reason="analyst dist not built in this shard — the suite runs in the analyst CI job")
def test_zero_evidence_giveup_suppression_behavioral_node_suite():
    result = subprocess.run(
        ["node", "--test", str(BEHAVIORAL_SUITE)],
        cwd=ANALYST,
        capture_output=True,
        text=True,
        timeout=180,
    )
    assert result.returncode == 0, (
        "the behavioral zero-evidence suppression suite failed — the give-up submit-push must "
        "never fire while a data-ask run holds zero evidence, and the run must terminate through "
        f"the zero-evidence fallback:\n{result.stdout[-3000:]}\n{result.stderr[-3000:]}"
    )
