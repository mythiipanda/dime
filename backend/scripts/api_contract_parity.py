import json
import re
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
HTTP = ROOT / "backend" / "analyst" / "http.ts"
OPENAPI = ROOT / "backend" / "analyst" / "http-assets" / "openapi.json"
EXEMPTIONS = SCRIPT.with_name("api_contract_exemptions.json")
FRONTEND = ROOT / "frontend"
MIN_ROUTE_OPERATIONS = 65
API_REFERENCE = re.compile(r"/api/[A-Za-z0-9_./{}-]*")
TEMPLATE_EXPRESSION = re.compile(r"\$\{[^}\n]*\}")
FRONTEND_SUFFIXES = {".ts", ".tsx", ".js", ".mjs"}
FRONTEND_SKIPPED_DIRS = {"node_modules", ".next", "e2e", "artifacts"}


def extract_routes(text):
    routes = []
    for match in re.finditer(r"\broute\(", text):
        index = match.end()
        while index < len(text) and text[index].isspace():
            index += 1
        if index >= len(text) or text[index] not in "\"'":
            continue
        quote = text[index]
        end = index + 1
        while end < len(text) and text[end] != quote:
            if text[end] == "\\":
                end += 1
            end += 1
        method = text[index + 1:end]
        index = end + 1
        while index < len(text) and text[index].isspace():
            index += 1
        if index >= len(text) or text[index] != ",":
            continue
        index += 1
        while index < len(text) and text[index].isspace():
            index += 1
        if index >= len(text) or text[index] != "/":
            continue
        end = index + 1
        escaped = False
        character_class = False
        while end < len(text):
            char = text[end]
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == "[":
                character_class = True
            elif char == "]":
                character_class = False
            elif char == "/" and not character_class:
                break
            end += 1
        if end < len(text):
            routes.append((method, text[index + 1:end]))
    return routes


def expand_alternation(path):
    match = re.search(r"\(([^()|]+(?:\|[^()|]+)+)\)", path)
    if not match:
        return [path]
    return [path[:match.start()] + part + path[match.end():] for part in match.group(1).split("|")]


def normalize_route_regex(pattern):
    path = pattern
    if path.startswith("^"):
        path = path[1:]
    if path.endswith("$"):
        path = path[:-1]
    path = path.replace("\\/", "/")
    path = re.sub(r"\(\[\^/\]\+\)", "{}", path)
    return path


def implemented_operations():
    operations = set()
    unsupported = []
    for method, pattern in extract_routes(HTTP.read_text(encoding="utf-8")):
        normalized = normalize_route_regex(pattern)
        for path in expand_alternation(normalized):
            residual = path.replace("{}", "")
            if re.search(r"[\\^$*+?()\[\]|]", residual):
                unsupported.append(f"{method} {pattern}")
                continue
            operations.add((method.upper(), path))
    return operations, unsupported


def normalize_spec_path(path):
    return re.sub(r"\{[^}/]+\}", "{}", path)


def spec_operations():
    document = json.loads(OPENAPI.read_text(encoding="utf-8"))
    operations = set()
    for path, methods in (document.get("paths") or {}).items():
        if not isinstance(methods, dict):
            continue
        for method in methods:
            if method.lower() in {"get", "post", "patch", "put", "delete", "head", "options"}:
                operations.add((method.upper(), normalize_spec_path(path)))
    return operations


def load_exemptions():
    if not EXEMPTIONS.exists():
        return {}
    raw = json.loads(EXEMPTIONS.read_text(encoding="utf-8"))
    operations = raw.get("operations", {}) if isinstance(raw, dict) else {}
    if not isinstance(operations, dict):
        raise ValueError("operations must be a JSON object")
    normalized = {}
    for key, reason in operations.items():
        parts = key.split(" ", 1)
        if len(parts) == 2:
            normalized[(parts[0].upper(), normalize_spec_path(parts[1]))] = reason
    return normalized


def spec_paths():
    return {path for _, path in spec_operations()}


def wildcard_path_matches(candidate, known):
    if candidate in known:
        return True
    parts = candidate.split("/")
    for path in known:
        other = path.split("/")
        if len(parts) != len(other):
            continue
        if all(left == right or left == "{}" or right == "{}" for left, right in zip(parts, other)):
            return True
    return False


def frontend_api_references():
    references = []
    for path in sorted(FRONTEND.rglob("*")):
        if not path.is_file() or path.suffix not in FRONTEND_SUFFIXES:
            continue
        relative = path.relative_to(FRONTEND)
        if any(part in FRONTEND_SKIPPED_DIRS for part in relative.parts[:-1]):
            continue
        if ".test." in path.name or ".spec." in path.name:
            continue
        original = path.read_text(encoding="utf-8", errors="replace")
        for line_number, line in enumerate(original.splitlines(), 1):
            text = TEMPLATE_EXPRESSION.sub("{}", line)
            for match in API_REFERENCE.finditer(text):
                token = match.group(0)
                if token.endswith("{}") and not token.endswith("/{}"):
                    token = token[:-2]
                if token in {"/api/", "/api"}:
                    continue
                references.append((f"frontend/{relative.as_posix()}", line_number, token))
    return references


def scan():
    failures = []
    implemented, unsupported = implemented_operations()
    documented = spec_operations()
    for item in unsupported:
        failures.append(f"unsupported route regex shape: {item}")
    if len(implemented) < MIN_ROUTE_OPERATIONS:
        failures.append(f"route extraction found only {len(implemented)} operations; expected at least {MIN_ROUTE_OPERATIONS}")
    try:
        exemptions = load_exemptions()
    except (OSError, json.JSONDecodeError, ValueError) as error:
        failures.append(f"could not load API exemption ledger: {error}")
        exemptions = {}
    for operation, reason in sorted(exemptions.items()):
        if operation not in implemented:
            failures.append(f"{operation[0]} {operation[1]}: stale API exemption")
        elif not isinstance(reason, str) or len(reason.strip()) < 20:
            failures.append(f"{operation[0]} {operation[1]}: exemption lacks a substantive reason")
    missing = sorted(operation for operation in implemented - documented if operation not in exemptions)
    for method, path in missing:
        failures.append(f"{method} {path}: implemented route missing from OpenAPI")
    for method, path in sorted(documented - implemented):
        failures.append(f"{method} {path}: OpenAPI operation has no implemented route")
    known_paths = {path for _, path in documented}
    for filename, line, candidate in frontend_api_references():
        if not wildcard_path_matches(candidate, known_paths):
            failures.append(f"{filename}:{line}: frontend API path {candidate} is absent from OpenAPI")
    return failures


def self_test():
    sample = r'''
        route("GET", /^\/api\/fixed$/, async ({ res }) => {});
        route("POST", /^\/api\/things\/([^/]+)\/action$/, async ({ res }) => {});
        route("POST", /^\/api\/boards\/(fill|seed)$/, async ({ res }) => {});
        route("GET", new RegExp("^/runtime"), async ({ res }) => {});
    '''
    failures = []
    routes = extract_routes(sample)
    if len(routes) != 3:
        failures.append(f"expected 3 regex-literal routes, got {len(routes)}")
    operations = set()
    for method, pattern in routes:
        for path in expand_alternation(normalize_route_regex(pattern)):
            operations.add((method, path))
    expected = {("GET", "/api/fixed"), ("POST", "/api/things/{}/action"), ("POST", "/api/boards/fill"), ("POST", "/api/boards/seed")}
    if operations != expected:
        failures.append(f"route normalization expected {sorted(expected)}, got {sorted(operations)}")
    if not wildcard_path_matches("/api/boards/{}", {"/api/boards/fill", "/api/boards/seed"}):
        failures.append("frontend wildcard path did not match concrete board operations")
    if wildcard_path_matches("/api/missing", {"/api/boards/fill"}):
        failures.append("frontend wildcard matcher accepted an unrelated path")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print(f"PASS  {len(expected)} route extraction and wildcard self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    failures = scan()
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} API contract parity violation(s)")
        return 1
    print("PASS  implemented routes, OpenAPI operations, and frontend API paths agree")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
