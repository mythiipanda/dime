import argparse
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "backend" / "data"
DATASET = "mythiix/dime-warehouse"
REVISION = "main"


def _url(name: str) -> str:
    return f"https://huggingface.co/datasets/{DATASET}/resolve/{REVISION}/{name}"


def _download(url: str, dest: Path, token: str) -> None:
    req = urllib.request.Request(url)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=60) as resp, open(dest, "wb") as out:
        while True:
            chunk = resp.read(1 << 20)
            if not chunk:
                break
            out.write(chunk)


def _sha256_streaming(path: Path) -> str:
    import hashlib
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(1 << 20)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def expected_warehouse_sha(token: str = "") -> str:
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        sha_file = Path(td) / "warehouse.duckdb.sha256"
        _download(_url("warehouse.duckdb.sha256"), sha_file, token)
        return sha_file.read_text().split()[0]


def warehouse_state(token: str = "") -> tuple[str, str | None]:
    expected = expected_warehouse_sha(token)
    target = DATA / "warehouse.duckdb"
    if not target.exists():
        return expected, None
    return expected, _sha256_streaming(target)


def fetch_warehouse(token: str = "") -> Path:
    DATA.mkdir(parents=True, exist_ok=True)
    expected, have = warehouse_state(token)
    target = DATA / "warehouse.duckdb"
    if have == expected:
        print(f"warehouse already matches CI fixture ({expected[:12]}...)")
        return target
    print(f"downloading CI warehouse fixture ({expected[:12]}...)")
    _download(_url("warehouse.duckdb"), target, token)
    have = _sha256_streaming(target)
    if have != expected:
        target.unlink(missing_ok=True)
        raise SystemExit(f"checksum mismatch: got {have}, want {expected}")
    print("checksum verified")
    return target


SHARD_WIDTH = 3


def shard_files(shard: int, width: int = SHARD_WIDTH) -> list[str]:
    tests = sorted((ROOT / "backend" / "tests").glob("test_*.py"))
    out = []
    for f in tests:
        rel = f.relative_to(ROOT)
        digest = subprocess.run(
            ["cksum"], input=str(rel).encode(),
            capture_output=True).stdout.split()[0]
        if int(digest) % width == shard:
            out.append(str(rel))
    return out


def run_shard(shard: int, extra: list[str]) -> int:
    files = shard_files(shard)
    print(f"shard {shard}: {len(files)} files")
    if not files:
        return 0
    cmd = [sys.executable, "-m", "pytest", *files, "-q",
           "-m", "not canonical_warehouse", "-n", "4", *extra]
    return subprocess.run(cmd, cwd=ROOT).returncode


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--shard", type=int, default=None, choices=list(range(SHARD_WIDTH)))
    parser.add_argument("--skip-fetch", action="store_true")
    parser.add_argument("--fetch-only", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--pytest-args", nargs=argparse.REMAINDER, default=[])
    args = parser.parse_args()
    if args.dry_run:
        expected, have = warehouse_state(os.environ.get("HF_TOKEN", ""))
        state = "missing" if have is None else ("matches" if have == expected else "differs")
        print(f"warehouse fixture {expected[:12]}...: local copy {state}; no download performed")
        shards = [args.shard] if args.shard is not None else list(range(SHARD_WIDTH))
        for shard in shards:
            files = shard_files(shard)
            print(f"shard {shard}: {len(files)} files")
        return 0 if have == expected else 1
    if not args.skip_fetch:
        fetch_warehouse(os.environ.get("HF_TOKEN", ""))
    if args.fetch_only:
        return 0
    shards = [args.shard] if args.shard is not None else list(range(SHARD_WIDTH))
    rc = 0
    for shard in shards:
        rc = run_shard(shard, args.pytest_args) or rc
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
