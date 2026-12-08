import json
import re
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
PACKAGE_DIRS = (Path("frontend"), Path("backend/analyst"))
DOCKERFILE = Path("backend/Dockerfile")
REQUIREMENTS = Path("backend/requirements.txt")
REQUIREMENTS_LOCK = Path("backend/requirements-lock.txt")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
FROM_RE = re.compile(r"^FROM\s+(?P<image>\S+?)(?:\s+AS\s+(?P<alias>\S+))?\s*$", re.IGNORECASE)
LOCK_ENTRY_RE = re.compile(r"^(?P<name>[A-Za-z0-9_.\-]+)==(?P<version>\S+?)(?:\s+\\)?\s*$")
LOCK_HASH_RE = re.compile(r"^--hash=sha256:(?P<hash>[0-9a-f]{64})$")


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


def normalize_name(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def parse_direct_requirements(text):
    entries = {}
    failures = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.match(r"^([A-Za-z0-9_.\-]+)==([^\s;#]+)\s*$", line)
        if not match:
            failures.append(f"requirements.txt: {line!r} is not an exact == pin")
            continue
        entries[normalize_name(match.group(1))] = match.group(2)
    return entries, failures


def parse_lock_entries(text):
    entries = {}
    failures = []
    index = 0
    lines = text.splitlines()
    while index < len(lines):
        line = lines[index]
        stripped = line.strip()
        index += 1
        if not stripped or stripped.startswith("#"):
            continue
        if line[:1].isspace():
            continue
        token = stripped[:-1].strip() if stripped.endswith("\\") else stripped
        match = re.match(r"^([A-Za-z0-9_.\-]+)==([^\s;#]+)$", token)
        if not match:
            failures.append(f"requirements-lock.txt: entry {stripped!r} is not an exact == pin")
            continue
        name = normalize_name(match.group(1))
        hashes = []
        while index < len(lines):
            continuation = lines[index].strip()
            if continuation.startswith("--hash="):
                hash_match = LOCK_HASH_RE.match(continuation[:-1].strip() if continuation.endswith("\\") else continuation)
                if not hash_match:
                    failures.append(f"requirements-lock.txt: malformed hash line {continuation!r}")
                else:
                    hashes.append(hash_match.group("hash"))
                index += 1
                continue
            if continuation.startswith("#") or not continuation:
                index += 1
                continue
            break
        if name in entries:
            failures.append(f"requirements-lock.txt: duplicate entry for {name}")
        entries[name] = {"version": match.group(2), "hashes": hashes}
    return entries, failures


def lock_failures(requirements_text, lock_text):
    direct, failures = parse_direct_requirements(requirements_text)
    entries, lock_parse_failures = parse_lock_entries(lock_text)
    failures.extend(lock_parse_failures)
    for name, entry in sorted(entries.items()):
        if not entry["hashes"]:
            failures.append(f"requirements-lock.txt: {name} has no sha256 artifact hashes")
        for digest in entry["hashes"]:
            if not SHA256_RE.match(digest):
                failures.append(f"requirements-lock.txt: {name} hash {digest!r} is not a sha256 hex digest")
    missing = sorted(set(direct) - set(entries))
    for name in missing:
        failures.append(f"requirements-lock.txt: direct requirement {name} is missing from the lock")
    for name, version in sorted(direct.items()):
        if name in entries and entries[name]["version"] != version:
            failures.append(
                f"requirements-lock.txt: {name} locked at {entries[name]['version']} "
                f"but requirements.txt pins {version}")
    return failures, direct, entries


def dockerfile_failures(text):
    failures = []
    from_count = 0
    for line in text.splitlines():
        match = FROM_RE.match(line.strip())
        if not match:
            continue
        from_count += 1
        image = match.group("image")
        digest = image.rsplit("@sha256:", 1)[-1] if "@sha256:" in image else ""
        if "@sha256:" not in image or not SHA256_RE.match(digest):
            failures.append(f"Dockerfile: base image {image!r} is not pinned by sha256 digest")
    if from_count == 0:
        failures.append("Dockerfile: no FROM lines found")
    if "--require-hashes" not in text:
        failures.append("Dockerfile: pip install must enforce --require-hashes")
    if "requirements-lock.txt" not in text:
        failures.append("Dockerfile: pip install must consume requirements-lock.txt")
    python_versions = re.findall(r"^FROM\s+python:(\d+\.\d+)[.-]", text, re.MULTILINE)
    return failures, python_versions


def image_failures():
    failures = []
    dockerfile_path = ROOT / DOCKERFILE
    requirements_path = ROOT / REQUIREMENTS
    lock_path = ROOT / REQUIREMENTS_LOCK
    for path in (dockerfile_path, requirements_path, lock_path):
        if not path.is_file():
            failures.append(f"missing {path.relative_to(ROOT).as_posix()}")
    if failures:
        return failures
    dockerfile_text = dockerfile_path.read_text(encoding="utf-8")
    dockerfile_problems, python_versions = dockerfile_failures(dockerfile_text)
    failures.extend(dockerfile_problems)
    lock_text = lock_path.read_text(encoding="utf-8")
    requirements_text = requirements_path.read_text(encoding="utf-8")
    lock_problems, _, _ = lock_failures(requirements_text, lock_text)
    failures.extend(lock_problems)
    if python_versions:
        expected = f"--python-version {python_versions[0]}"
        if expected not in lock_text:
            failures.append(
                f"requirements-lock.txt: lock header lacks {expected!r} matching the Dockerfile runtime base")
    return failures


def scan():
    failures = []
    for relative in PACKAGE_DIRS:
        failures.extend(package_failures(relative))
    failures.extend(image_failures())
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
    digest = "a" * 64
    good_lock = (
        "# This file was autogenerated by uv via the following command:\n"
        "#    uv pip compile requirements.txt --generate-hashes --python-version 3.11 -o requirements-lock.txt\n"
        "alpha==1.2.3 \\\n"
        f"    --hash=sha256:{digest} \\\n"
        f"    --hash=sha256:{digest}\n"
        "    # via -r requirements.txt\n"
        "beta==2.3.4 \\\n"
        f"    --hash=sha256:{digest}\n"
        "    # via alpha\n"
    )
    direct_text = "alpha==1.2.3\n# a comment\n\nbeta==2.3.4\n"
    lock_problems, direct, entries = lock_failures(direct_text, good_lock)
    if lock_problems:
        failures.append(f"clean lock fixture reported violations: {lock_problems}")
    if direct != {"alpha": "1.2.3", "beta": "2.3.4"}:
        failures.append(f"direct requirement parse drifted: {direct}")
    if entries["alpha"]["hashes"] != [digest, digest] or entries["beta"]["hashes"] != [digest]:
        failures.append(f"lock hash parse drifted: {entries}")
    drifted = good_lock.replace("alpha==1.2.3", "alpha==1.2.4")
    drift_problems, _, _ = lock_failures(direct_text, drifted)
    expected_drift = ["requirements-lock.txt: alpha locked at 1.2.4 but requirements.txt pins 1.2.3"]
    if drift_problems != expected_drift:
        failures.append(f"version drift fixture expected {expected_drift}, got {drift_problems}")
    hashless = good_lock.replace(f"beta==2.3.4 \\\n    --hash=sha256:{digest}\n", "beta==2.3.4\n", 1)
    hashless_problems, _, _ = lock_failures(direct_text, hashless)
    expected_hashless = ["requirements-lock.txt: beta has no sha256 artifact hashes"]
    if hashless_problems != expected_hashless:
        failures.append(f"hashless fixture expected {expected_hashless}, got {hashless_problems}")
    missing = lock_failures("alpha==1.2.3\ngamma==9.9.9\n", good_lock)[0]
    if "requirements-lock.txt: direct requirement gamma is missing from the lock" not in missing:
        failures.append(f"missing direct dependency was not rejected: {missing}")
    bad_direct = lock_failures("alpha>=1.0\n", good_lock)[0]
    if "requirements.txt: 'alpha>=1.0' is not an exact == pin" not in bad_direct:
        failures.append(f"unpinned direct requirement was not rejected: {bad_direct}")
    good_dockerfile = (
        f"FROM python:3.11-slim-bookworm@sha256:{digest} AS runtime\n"
        "RUN pip install --no-cache-dir --require-hashes -r requirements-lock.txt\n"
    )
    dockerfile_problems, python_versions = dockerfile_failures(good_dockerfile)
    if dockerfile_problems:
        failures.append(f"clean Dockerfile fixture reported violations: {dockerfile_problems}")
    if python_versions != ["3.11"]:
        failures.append(f"python version extraction drifted: {python_versions}")
    unpinned = dockerfile_failures("FROM python:3.11-slim-bookworm AS runtime\nRUN pip install --require-hashes -r requirements-lock.txt\n")[0]
    if not any("not pinned by sha256 digest" in problem for problem in unpinned):
        failures.append(f"unpinned base image was not rejected: {unpinned}")
    no_hashes = dockerfile_failures(f"FROM python:3.11-slim-bookworm@sha256:{digest}\nRUN pip install -r requirements.txt\n")[0]
    if "Dockerfile: pip install must enforce --require-hashes" not in no_hashes:
        failures.append(f"hashless pip install was not rejected: {no_hashes}")
    if normalize_name("NBA_API") != "nba-api" or normalize_name("zope.interface") != "zope-interface":
        failures.append("name normalization drifted")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print("PASS  12 self-test case(s)")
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
    print("PASS  Bun and npm lockfiles select identical root dependency versions and the image inputs are reproducible")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
