import ast
import glob
import json
import shlex
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
EXEMPTIONS = SCRIPT.with_name("test_discovery_exemptions.json")
E2E_TIERS = {"replay", "integration", "regression", "live"}


def string_literals(path, suffix):
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    return {node.value for node in ast.walk(tree)
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and node.value.endswith(suffix)}


def patterns_from_command(command):
    parts = shlex.split(command)
    if "--test" not in parts:
        return []
    index = parts.index("--test")
    return [part for part in parts[index + 1:] if "*" in part]


def test_patterns(package_path):
    package = json.loads(package_path.read_text(encoding="utf-8"))
    return patterns_from_command(package.get("scripts", {}).get("test", ""))


def matched_files(root, patterns):
    matched = set()
    for pattern in patterns:
        for name in glob.glob(pattern, root_dir=root, recursive=True):
            path = root / name
            if path.is_file():
                matched.add(path.relative_to(root).as_posix())
    return matched


def filesystem_tests(root, suffixes, skipped_dirs):
    found = []
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix not in suffixes:
            continue
        relative = path.relative_to(root)
        if any(part in skipped_dirs for part in relative.parts[:-1]):
            continue
        found.append(relative.as_posix())
    return sorted(found)


def load_exemptions(path=EXEMPTIONS):
    if not path.exists():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("exemption ledger must be a JSON object")
    exemptions = raw.get("exemptions", {})
    if not isinstance(exemptions, dict):
        raise ValueError("exemptions must be a JSON object")
    return exemptions


def has_test_function(path):
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    except (OSError, SyntaxError, UnicodeDecodeError):
        return False
    return any(isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_") for node in ast.walk(tree))


GENERIC_FIXTURE_TOKENS = {"fixture", "fixtures", "awards", "slice1", "slice2", "pre", "test", "sample", "json", "html"}


def fixture_stem_used(stem, test_text):
    if stem in test_text:
        return True
    parts = [part for part in stem.replace("-", "_").split("_") if part and part not in GENERIC_FIXTURE_TOKENS]
    for size in range(1, min(3, len(parts)) + 1):
        for index in range(0, len(parts) - size + 1):
            token = "_".join(parts[index:index + size])
            if len(token) >= 4 and token in test_text:
                return True
    return False


def python_discovery_failures(root):
    failures = []
    tests_root = root / "backend" / "tests"
    if not tests_root.exists():
        return ["backend/tests: python test root is missing"]
    test_files = sorted(tests_root.glob("test_*.py"))
    for path in sorted(tests_root.rglob("*.py")):
        relative = path.relative_to(tests_root)
        if "__pycache__" in relative.parts or path.name == "__init__.py":
            continue
        shallow_selected = len(relative.parts) == 1 and path.name.startswith("test_") and path.name.endswith(".py")
        if shallow_selected:
            continue
        if path.name.startswith("test_") or path.name.endswith("_test.py") or has_test_function(path):
            failures.append(f"backend/tests/{relative.as_posix()}: python test is outside the CI backend/tests/test_*.py shard glob")
    test_text = "\n".join(path.read_text(encoding="utf-8", errors="ignore") for path in test_files)
    fixtures_root = tests_root / "fixtures"
    if fixtures_root.exists():
        for path in sorted(fixtures_root.rglob("*")):
            if path.is_file() and not fixture_stem_used(path.stem, test_text):
                failures.append(f"backend/tests/{path.relative_to(tests_root).as_posix()}: fixture is not referenced by any discovered python test")
    return failures


def e2e_discovery_failures(root):
    failures = []
    tests_root = root / "frontend" / "e2e" / "tests"
    if not tests_root.exists():
        return ["frontend/e2e/tests: browser spec root is missing"]
    names = {}
    for path in sorted(tests_root.rglob("*.spec.ts")):
        relative = path.relative_to(tests_root)
        owner = relative.parts[0] if len(relative.parts) > 1 and relative.parts[0] in E2E_TIERS else None
        if owner is None:
            failures.append(f"frontend/e2e/tests/{relative.as_posix()}: browser spec is unreachable because no tier owns it")
            continue
        names.setdefault(path.name, set()).add(owner)
    for name, owners in sorted(names.items()):
        if len(owners) != 1:
            failures.append(f"frontend/e2e/tests: {name} has multiple tier owners: {', '.join(sorted(owners))}")
    for path in sorted(tests_root.rglob("*")):
        if not path.is_file() or path.suffix == ".ts":
            continue
        relative = path.relative_to(tests_root)
        snapshot_parent = path.parent.name.endswith(".spec.ts-snapshots")
        owning_spec = path.parent.parent / path.parent.name[: -len("-snapshots")] if snapshot_parent else None
        if not snapshot_parent or owning_spec is None or not owning_spec.exists() or path.suffix != ".png":
            failures.append(f"frontend/e2e/tests/{relative.as_posix()}: browser fixture is not owned by a tiered spec snapshot oracle")
    return failures


def scan(root=ROOT):
    root = Path(root)
    analyst = root / "backend" / "analyst"
    frontend = root / "frontend"
    failures = []
    exemptions = load_exemptions(root / "backend" / "scripts" / "test_discovery_exemptions.json")
    verify_tests = string_literals(analyst / "verify.py", ".test.mjs")
    analyst_patterns = test_patterns(analyst / "package.json")
    wildcard_matches = matched_files(analyst, analyst_patterns)
    root_tests = filesystem_tests(analyst, {".mjs"}, {"test", "node_modules", "dist"})
    root_tests = [name for name in root_tests if "/" not in name and name.endswith(".test.mjs")]
    for name in root_tests:
        if name in verify_tests or name in wildcard_matches:
            continue
        reason = exemptions.get(f"backend/analyst/{name}")
        if not isinstance(reason, str) or len(reason.strip()) < 20:
            failures.append(f"backend/analyst/{name}: unreachable from npm test and lacking a substantive exemption")
    nested_tests = filesystem_tests(analyst / "test", {".mjs"}, set())
    for name in nested_tests:
        relative = f"test/{name}"
        if relative not in wildcard_matches:
            ledger_name = f"backend/analyst/{relative}"
            reason = exemptions.get(ledger_name)
            if not isinstance(reason, str) or len(reason.strip()) < 20:
                failures.append(f"{ledger_name}: unmatched by backend/analyst package test glob")
    frontend_patterns = test_patterns(frontend / "package.json")
    frontend_matches = matched_files(frontend, frontend_patterns)
    frontend_tests = filesystem_tests(frontend, {".ts", ".tsx"}, {"node_modules", ".next", "e2e"})
    frontend_tests = [name for name in frontend_tests if name.endswith((".test.ts", ".test.tsx"))]
    for name in frontend_tests:
        if name in frontend_matches:
            continue
        ledger_name = f"frontend/{name}"
        reason = exemptions.get(ledger_name)
        if not isinstance(reason, str) or len(reason.strip()) < 20:
            failures.append(f"{ledger_name}: unmatched by frontend package test glob")
    failures.extend(python_discovery_failures(root))
    failures.extend(e2e_discovery_failures(root))
    existing = {f"backend/analyst/{name}" for name in root_tests}
    existing.update(f"backend/analyst/test/{name}" for name in nested_tests)
    existing.update(f"frontend/{name}" for name in frontend_tests)
    for name in sorted(exemptions):
        if name not in existing:
            failures.append(f"{name}: stale exemption for a missing test file")
    return failures


def self_test():
    cases = [
        ("python verify.py && node --test test/*.test.mjs", ["test/*.test.mjs"]),
        ("tsx --test lib/*.test.ts lib/*.test.tsx *.test.tsx *.test.ts",
         ["lib/*.test.ts", "lib/*.test.tsx", "*.test.tsx", "*.test.ts"]),
        ("node tests.mjs", []),
    ]
    failures = []
    for command, expected in cases:
        actual = patterns_from_command(command)
        if actual != expected:
            failures.append(f"{command}: expected {expected}, got {actual}")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print(f"PASS  {len(cases)} self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    try:
        failures = scan()
    except (OSError, ValueError, json.JSONDecodeError, SyntaxError) as error:
        print(f"FAIL  {error}")
        return 2
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} test-discovery violation(s)")
        return 1
    print("PASS  every discoverable unit, python, and browser test is reached or explicitly owned")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
