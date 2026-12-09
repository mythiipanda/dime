import argparse
import json
import math
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
DATA = ROOT / "backend" / "data"
DATASET = "mythiix/dime-warehouse"
REVISION = "main"
DURATION_MANIFEST = ROOT / "backend" / "test-durations.json"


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
BALANCE_TOLERANCE = 0.15


def test_file_paths(root: Path = ROOT) -> list[str]:
    return sorted(str(path.relative_to(root)) for path in (root / "backend" / "tests").glob("test_*.py"))


def load_duration_manifest(path: Path = DURATION_MANIFEST) -> dict[str, int]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if payload.get("schema_version") != 1 or payload.get("suite") != "backend-python":
        raise ValueError(f"invalid backend test duration manifest at {path}")
    files = payload.get("files")
    if not isinstance(files, dict):
        raise ValueError(f"duration manifest at {path} has no files mapping")
    durations = {}
    for name, value in files.items():
        if not isinstance(name, str) or not name.startswith("backend/tests/test_") or not name.endswith(".py"):
            raise ValueError(f"duration manifest has invalid test path {name!r}")
        if not isinstance(value, int) or value < 0:
            raise ValueError(f"duration manifest has invalid duration for {name}")
        durations[name] = value
    return durations


def fallback_duration_ms(durations: dict[str, int]) -> int:
    values = sorted(durations.values())
    if not values:
        return 1
    return max(1, values[len(values) // 2])


def duration_costs(files: list[str], durations: dict[str, int]) -> dict[str, int]:
    fallback = fallback_duration_ms(durations)
    return {name: durations.get(name, fallback) for name in files}


def shard_objective(totals: list[int]) -> tuple[int, int, int]:
    return max(totals), max(totals) - min(totals), sum(total * total for total in totals)


def improve_duration_shards(buckets: list[list[str]], costs: dict[str, int]) -> list[list[str]]:
    width = len(buckets)
    totals = [sum(costs[name] for name in bucket) for bucket in buckets]
    iterations = max(1, sum(len(bucket) for bucket in buckets) * 2)
    for _ in range(iterations):
        current = shard_objective(totals)
        best_key = None
        best_action = None
        for source in range(width):
            for name in sorted(buckets[source]):
                cost = costs[name]
                for target in range(width):
                    if source == target:
                        continue
                    moved = list(totals)
                    moved[source] -= cost
                    moved[target] += cost
                    objective = shard_objective(moved)
                    if objective < current:
                        key = (objective, 0, source, target, name)
                        if best_key is None or key < best_key:
                            best_key = key
                            best_action = ("move", source, target, name, None)
        for left in range(width):
            for right in range(left + 1, width):
                for left_name in sorted(buckets[left]):
                    for right_name in sorted(buckets[right]):
                        swapped = list(totals)
                        swapped[left] += costs[right_name] - costs[left_name]
                        swapped[right] += costs[left_name] - costs[right_name]
                        objective = shard_objective(swapped)
                        if objective < current:
                            key = (objective, 1, left, right, left_name, right_name)
                            if best_key is None or key < best_key:
                                best_key = key
                                best_action = ("swap", left, right, left_name, right_name)
        if best_action is None:
            break
        action, source, target, source_name, target_name = best_action
        buckets[source].remove(source_name)
        if action == "move":
            buckets[target].append(source_name)
            totals[source] -= costs[source_name]
            totals[target] += costs[source_name]
        else:
            buckets[target].remove(target_name)
            buckets[source].append(target_name)
            buckets[target].append(source_name)
            totals[source] += costs[target_name] - costs[source_name]
            totals[target] += costs[source_name] - costs[target_name]
    return buckets


def assign_duration_shards(files: list[str], durations: dict[str, int], width: int = SHARD_WIDTH) -> list[list[str]]:
    costs = duration_costs(files, durations)
    buckets = [[] for _ in range(width)]
    totals = [0] * width
    ordered = sorted(files, key=lambda name: (-costs[name], name))
    for name in ordered:
        shard = min(range(width), key=lambda index: (totals[index], len(buckets[index]), index))
        buckets[shard].append(name)
        totals[shard] += costs[name]
    return improve_duration_shards(buckets, costs)


def shard_totals(buckets: list[list[str]], durations: dict[str, int]) -> list[int]:
    costs = duration_costs(sorted(name for bucket in buckets for name in bucket), durations)
    return [sum(costs[name] for name in bucket) for bucket in buckets]


def nearest_rank_p95(values: list[int]) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[max(0, math.ceil(len(ordered) * 0.95) - 1)]


def shard_balance_ratio(totals: list[int]) -> float:
    if not totals or not any(totals):
        return 1.0
    mean = sum(totals) / len(totals)
    return nearest_rank_p95(totals) / mean if mean else 1.0


def shard_files(shard: int, width: int = SHARD_WIDTH, durations: dict[str, int] | None = None) -> list[str]:
    files = test_file_paths()
    measured = load_duration_manifest() if durations is None else durations
    buckets = assign_duration_shards(files, measured, width)
    costs = duration_costs(files, measured)
    return sorted(buckets[shard], key=lambda name: (-costs[name], name))


def duration_records_from_artifacts(paths: list[Path]) -> dict[str, list[int]]:
    grouped = {}
    for path in paths:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if payload.get("schema_version") != 1 or not isinstance(payload.get("records"), list):
            raise ValueError(f"invalid duration telemetry artifact at {path}")
        for row in payload["records"]:
            if row.get("kind") != "test_file" or row.get("suite") != "backend-python":
                continue
            subject = row.get("subject")
            duration = row.get("duration_ms")
            if not isinstance(subject, str) or not subject.startswith("backend/tests/test_"):
                continue
            if not isinstance(duration, int) or duration < 0:
                raise ValueError(f"invalid test-file duration in {path}")
            grouped.setdefault(subject, []).append(duration)
    return grouped


def write_duration_manifest(artifacts: list[Path], output: Path = DURATION_MANIFEST) -> dict[str, int]:
    grouped = duration_records_from_artifacts(artifacts)
    current = test_file_paths()
    durations = {name: nearest_rank_p95(grouped[name]) for name in current if name in grouped}
    for name in current:
        durations.setdefault(name, 0)
    durations = dict(sorted(durations.items()))
    payload = {
        "schema_version": 1,
        "suite": "backend-python",
        "measurement": "pytest-xdist-loadfile-wall-clock",
        "aggregation": "nearest-rank-p95",
        "files": durations,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return durations


def write_test_file_duration_artifact(fragment_dir: Path, output: Path, runner: str) -> int:
    from shared.duration_telemetry import append_duration_records, duration_record, iso_timestamp
    rows = {}
    for fragment in sorted(fragment_dir.glob("*.json")):
        payload = json.loads(fragment.read_text(encoding="utf-8"))
        if payload.get("schema_version") != 1 or not isinstance(payload.get("records"), list):
            raise ValueError(f"invalid pytest duration fragment at {fragment}")
        for row in payload["records"]:
            test_file = row.get("file")
            if test_file in rows:
                raise ValueError(f"duplicate pytest duration fragment for {test_file}")
            rows[test_file] = row
    records = []
    for test_file in sorted(rows):
        row = rows[test_file]
        failed = bool(row.get("failed"))
        records.append(duration_record(
            runner,
            "test_file",
            "backend-python",
            test_file,
            "failed" if failed else "passed",
            1 if failed else 0,
            iso_timestamp(int(row["started_ms"])),
            int(row["duration_ms"]),
        ))
    output.parent.mkdir(parents=True, exist_ok=True)
    output.unlink(missing_ok=True)
    append_duration_records(output, records)
    return len(records)


def run_shard(shard: int, extra: list[str]) -> int:
    files = shard_files(shard)
    print(f"shard {shard}: {len(files)} files")
    if not files:
        return 0
    cmd = [sys.executable, "-m", "pytest", *files, "-q",
           "-m", "not canonical_warehouse", "-n", "4", "--dist", "loadfile",
           "--no-loadscope-reorder", *extra]
    return subprocess.run(cmd, cwd=ROOT).returncode


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--shard", type=int, default=None, choices=list(range(SHARD_WIDTH)))
    parser.add_argument("--list-shard", type=int, default=None, choices=list(range(SHARD_WIDTH)))
    parser.add_argument("--skip-fetch", action="store_true")
    parser.add_argument("--fetch-only", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--merge-duration-fragments", type=Path)
    parser.add_argument("--duration-output", type=Path)
    parser.add_argument("--runner", default="github-actions")
    parser.add_argument("--write-duration-manifest", action="store_true")
    parser.add_argument("--duration-manifest", type=Path, default=DURATION_MANIFEST)
    parser.add_argument("--duration-artifacts", nargs="+", type=Path, default=[])
    parser.add_argument("--pytest-args", nargs=argparse.REMAINDER, default=[])
    args = parser.parse_args()
    if args.merge_duration_fragments is not None:
        if args.duration_output is None:
            parser.error("--merge-duration-fragments requires --duration-output")
        count = write_test_file_duration_artifact(args.merge_duration_fragments, args.duration_output, args.runner)
        print(f"merged {count} pytest test-file duration record(s)")
        return 0
    if args.duration_output is not None:
        parser.error("--duration-output requires --merge-duration-fragments")
    if args.write_duration_manifest:
        if not args.duration_artifacts:
            parser.error("--write-duration-manifest requires --duration-artifacts")
        durations = write_duration_manifest(args.duration_artifacts, args.duration_manifest)
        print(f"wrote {len(durations)} measured backend test duration(s) to {args.duration_manifest}")
        return 0
    if args.duration_artifacts:
        parser.error("--duration-artifacts requires --write-duration-manifest")
    if args.list_shard is not None:
        for name in shard_files(args.list_shard):
            print(name)
        return 0
    if args.dry_run:
        expected, have = warehouse_state(os.environ.get("HF_TOKEN", ""))
        state = "missing" if have is None else ("matches" if have == expected else "differs")
        print(f"warehouse fixture {expected[:12]}...: local copy {state}; no download performed")
        shards = [args.shard] if args.shard is not None else list(range(SHARD_WIDTH))
        durations = load_duration_manifest()
        for shard in shards:
            files = shard_files(shard, durations=durations)
            total = sum(duration_costs(files, durations).values())
            print(f"shard {shard}: {len(files)} files, estimated {total} ms")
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
