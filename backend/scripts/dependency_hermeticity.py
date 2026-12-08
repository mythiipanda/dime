import json
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
PACKAGE_DIRS = (Path("frontend"), Path("backend/analyst"))


def strip_jsonc_trailing_commas(text):
    output = []
    index = 0
    in_string = False
    escaped = False
    while index < len(text):
        char = text[index]
        if in_string:
            output.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            index += 1
            continue
        if char == '"':
            in_string = True
            output.append(char)
            index += 1
            continue
        if char == ",":
            lookahead = index + 1
            while lookahead < len(text) and text[lookahead].isspace():
                lookahead += 1
            if lookahead < len(text) and text[lookahead] in "}]":
                index += 1
                continue
        output.append(char)
        index += 1
    return "".join(output)


def read_json(path, jsonc=False):
    text = path.read_text(encoding="utf-8")
    if jsonc:
        text = strip_jsonc_trailing_commas(text)
    return json.loads(text)


def dependency_names(package):
    names = set((package.get("dependencies") or {}).keys())
    names.update((package.get("devDependencies") or {}).keys())
    return sorted(names)


def bun_version(entry):
    if not isinstance(entry, list) or not entry or not isinstance(entry[0], str):
        return None
    return entry[0].rsplit("@", 1)[-1]


def alignment_mismatches(package, bun, npm):
    bun_packages = bun.get("packages") or {}
    npm_packages = npm.get("packages") or {}
    mismatches = []
    for name in dependency_names(package):
        bun_selected = bun_version(bun_packages.get(name))
        npm_entry = npm_packages.get(f"node_modules/{name}") or {}
        npm_selected = npm_entry.get("version")
        if bun_selected != npm_selected:
            mismatches.append(f"{name}: bun={bun_selected or '<missing>'} npm={npm_selected or '<missing>'}")
    return mismatches


def package_failures(relative):
    base = ROOT / relative
    package_path = base / "package.json"
    bun_path = base / "bun.lock"
    npm_path = base / "package-lock.json"
    failures = []
    for path in (package_path, bun_path, npm_path):
        if not path.is_file():
            failures.append(f"{relative.as_posix()}: missing {path.name}")
    if failures:
        return failures
    try:
        package = read_json(package_path)
        bun = read_json(bun_path, jsonc=True)
        npm = read_json(npm_path)
    except (OSError, json.JSONDecodeError, TypeError) as error:
        return [f"{relative.as_posix()}: lockfile or manifest parse failed: {error}"]
    if not isinstance(bun.get("lockfileVersion"), int):
        failures.append(f"{relative.as_posix()}: bun.lock lacks a numeric lockfileVersion")
    if not isinstance(npm.get("lockfileVersion"), int):
        failures.append(f"{relative.as_posix()}: package-lock.json lacks a numeric lockfileVersion")
    for mismatch in alignment_mismatches(package, bun, npm):
        failures.append(f"{relative.as_posix()}: {mismatch}")
    return failures


def scan():
    failures = []
    for relative in PACKAGE_DIRS:
        failures.extend(package_failures(relative))
    return failures


def self_test():
    package = {"dependencies": {"alpha": "^1.0.0"}, "devDependencies": {"beta": "^2.0.0"}}
    bun = {"packages": {"alpha": ["alpha@1.2.3"], "beta": ["beta@2.3.4"]}}
    npm = {"packages": {"node_modules/alpha": {"version": "1.2.3"}, "node_modules/beta": {"version": "2.3.4"}}}
    failures = []
    if alignment_mismatches(package, bun, npm):
        failures.append("aligned fixture reported a mismatch")
    npm["packages"]["node_modules/beta"]["version"] = "2.3.5"
    expected = ["beta: bun=2.3.4 npm=2.3.5"]
    actual = alignment_mismatches(package, bun, npm)
    if actual != expected:
        failures.append(f"mismatch fixture expected {expected}, got {actual}")
    if strip_jsonc_trailing_commas('{"a": [1,],}') != '{"a": [1]}':
        failures.append("jsonc trailing-comma stripper changed the wrong bytes")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print("PASS  3 self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    failures = scan()
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} dependency hermeticity violation(s)")
        return 1
    print("PASS  Bun and npm lockfiles select identical root dependency versions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
