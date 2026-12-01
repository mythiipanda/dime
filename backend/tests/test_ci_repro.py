import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import ci_repro

ROOT = Path(__file__).resolve().parents[2]


def test_shard_files_match_ci_cksum_semantics():
    for shard in (0, 1):
        files = ci_repro.shard_files(shard)
        assert files, f"shard {shard} empty"
        for rel in files:
            digest = subprocess.run(
                ["cksum"], input=rel.encode(), capture_output=True).stdout.split()[0]
            assert int(digest) % 2 == shard
    assert sorted(ci_repro.shard_files(0) + ci_repro.shard_files(1)) == sorted(
        str(p.relative_to(ROOT))
        for p in (ROOT / "backend" / "tests").glob("test_*.py"))


def test_shard_partition_is_total_and_disjoint():
    zero = set(ci_repro.shard_files(0))
    one = set(ci_repro.shard_files(1))
    assert not (zero & one), "shards must be disjoint"
    assert "backend/tests/test_ci_repro.py" in zero | one


def test_help_runs():
    rc = subprocess.run(
        [sys.executable, str(ROOT / "backend" / "scripts" / "ci_repro.py"), "--help"],
        capture_output=True).returncode
    assert rc == 0
