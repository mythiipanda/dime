import ast
import glob
import json
import shlex
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
ANALYST = ROOT / "backend" / "analyst"
FRONTEND = ROOT / "frontend"
EXEMPTIONS = SCRIPT.with_name("test_discovery_exemptions.json")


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


def load_exemptions():
    if not EXEMPTIONS.exists():
        return {}
    raw = json.loads(EXEMPTIONS.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("exemption ledger must be a JSON object")
    exemptions = raw.get("exemptions", {})
    if not isinstance(exemptions, dict):
        raise ValueError("exemptions must be a JSON object")
    return exemptions


def scan():
    failures = []
    exemptions = load_exemptions()
    verify_tests = string_literals(ANALYST / "verify.py", ".test.mjs")
    analyst_patterns = test_patterns(ANALYST / "package.json")
    wildcard_matches = matched_files(ANALYST, analyst_patterns)
    root_tests = filesystem_tests(ANALYST, {".mjs"}, {"test", "node_modules", "dist"})
    root_tests = [name for name in root_tests if "/" not in name and name.endswith(".test.mjs")]
    for name in root_tests:
        if name in verify_tests or name in wildcard_matches:
            continue
        reason = exemptions.get(f"backend/analyst/{name}")
        if not isinstance(reason, str) or len(reason.strip()) < 20:
            failures.append(f"backend/analyst/{name}: unreachable from npm test and lacking a substantive exemption")
    nested_tests = filesystem_tests(ANALYST / "test", {".mjs"}, set())
    for name in nested_tests:
        relative = f"test/{name}"
        if relative not in wildcard_matches:
            ledger_name = f"backend/analyst/{relative}"
            reason = exemptions.get(ledger_name)
            if not isinstance(reason, str) or len(reason.strip()) < 20:
                failures.append(f"{ledger_name}: unmatched by backend/analyst package test glob")
    frontend_patterns = test_patterns(FRONTEND / "package.json")
    frontend_matches = matched_files(FRONTEND, frontend_patterns)
    frontend_tests = filesystem_tests(FRONTEND, {".ts", ".tsx"}, {"node_modules", ".next", "e2e"})
    frontend_tests = [name for name in frontend_tests if name.endswith((".test.ts", ".test.tsx"))]
    for name in frontend_tests:
        if name in frontend_matches:
            continue
        ledger_name = f"frontend/{name}"
        reason = exemptions.get(ledger_name)
        if not isinstance(reason, str) or len(reason.strip()) < 20:
            failures.append(f"{ledger_name}: unmatched by frontend package test glob")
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
    print("PASS  every discoverable unit test is reached or explicitly exempted")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
