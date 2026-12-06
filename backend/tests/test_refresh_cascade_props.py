import sys
import types
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw

ORDER = [name for name, *_ in rw.SEEDERS]
NAMES = set(ORDER)


def test_seeder_names_unique():
    assert len(ORDER) == len(NAMES)


def test_seeders_topological_order():
    pos = {n: i for i, n in enumerate(ORDER)}
    for name, deps in rw.SEEDER_DEPENDS.items():
        assert name in pos, f"{name} in SEEDER_DEPENDS but not a seeder"
        for dep in deps:
            assert dep in pos, f"{name} depends on {dep}, not a seeder"
            assert pos[dep] < pos[name], (
                f"{name} (position {pos[name]}) runs before its dependency "
                f"{dep} (position {pos[dep]}) — the failure cascade cannot "
                f"skip it and it builds on pre-refresh data")


def test_depends_entries_are_real_seeders():
    for name, deps in rw.SEEDER_DEPENDS.items():
        assert name in NAMES
        for dep in deps:
            assert dep in NAMES


def _transitive_deps(name: str) -> set[str]:
    seen: set[str] = set()
    stack = list(rw.SEEDER_DEPENDS.get(name, []))
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(rw.SEEDER_DEPENDS.get(cur, []))
    return seen


def _drive(failset: set[str]):
    def fake_run(cmd, **kwargs):
        script = Path(cmd[1]).name
        if script == "seed_tracking.py" and "--seasons" in cmd:
            name = "tracking_history"
        elif script == "seed_tracking.py":
            name = "tracking"
        else:
            matches = [n for n, s, *_ in rw.SEEDERS if s == script]
            assert len(matches) == 1, f"script {script} shared across seeders"
            name = matches[0]
        rc = 1 if name in failset else 0
        return types.SimpleNamespace(returncode=rc, stdout="", stderr="")

    def fake_stints(**kwargs):
        return 1 if "stints" in failset else 0

    orig_run = rw.subprocess.run
    orig_stints = rw.run_stints_parallel
    rw.subprocess.run = fake_run
    rw.run_stints_parallel = fake_stints
    try:
        failures, skipped = rw.run_seeders(
            warehouse=Path("/tmp/nonexistent-prop.duckdb"),
            season="2025-26", only=None, dry_run=False)
    finally:
        rw.subprocess.run = orig_run
        rw.run_stints_parallel = orig_stints
    return failures, skipped


def test_failed_boxscores_skips_wowy_derived():
    failures, skipped = _drive({"boxscores_incremental"})
    assert "boxscores_incremental" in failures
    assert "wowy_derived" in skipped
    assert "on_off_derived" in skipped
    assert "repair_boxscores_ext" in skipped
    assert "current_season" not in skipped
    assert "stints" not in skipped


def test_failed_stints_skips_wowy_derived_only():
    failures, skipped = _drive({"stints"})
    assert "stints" in failures
    assert "wowy_derived" in skipped
    assert "boxscores_incremental" not in failures
    assert "on_off_derived" not in skipped


def test_no_failures_nothing_skipped():
    failures, skipped = _drive(set())
    assert failures == []
    assert skipped == {}


@given(failset=st.sets(st.sampled_from(ORDER), max_size=12))
@settings(max_examples=80, deadline=None)
def test_cascade_partition_and_cause_properties(failset):
    failures, skipped = _drive(set(failset))
    failset = set(failset)
    skipped_names = set(skipped)
    ran_ok = [n for n in ORDER if n not in failures and n not in skipped_names]

    assert set(failures) <= failset
    for n in failset:
        assert n in failures or n in skipped_names
    assert not (set(failures) & skipped_names)

    for n in skipped_names:
        direct = set(rw.SEEDER_DEPENDS.get(n, []))
        assert direct & (set(failures) | skipped_names), (
            f"{n} skipped but no dependency failed or was skipped")

    for n in ran_ok:
        tainted = _transitive_deps(n) & (set(failures) | skipped_names)
        assert not tainted, (
            f"{n} ran despite tainted transitive dependencies {tainted}")
