import ast
import math
import posixpath
import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
EXCLUDED_DIRS = {"node_modules", ".next", "dist", "__pycache__", ".git", "out", "coverage"}
EXCLUDED_PREFIXES = (("backend", "data"),)
TEXT_SUFFIXES = {".py", ".pyi", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
                 ".json", ".jsonc", ".json5", ".yml", ".yaml", ".toml", ".sh", ".ps1", ".env",
                 ".html", ".css", ".md", ".txt", ".sql", ".example", ".template", ""}
SOURCE_SUFFIXES = {".py", ".pyi", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"}

PRIVATE_KEY_BLOCK = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----")
SECRET_TOKENS = (
    ("aws-access-key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("github-token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("github-pat", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b")),
    ("slack-token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("stripe-live-key", re.compile(r"\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b")),
    ("openai-style-key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
)
ASSIGNMENT = re.compile(
    r"(?i)\b(api[_-]?key|secret|token|password|passwd|client[_-]?secret)\b"
    r"[\s\"']*[:=][\s\"']*([A-Za-z0-9+/=_-]{24,})"
)
PLACEHOLDER_HINTS = ("...", "example", "your", "xxx", "<", "placeholder", "changeme", "redacted",
                     "dummy", "sample", "fake", "notreal", "insert", "replace", "secret", "test", "leak")
ENTROPY_GATED_TOKENS = {"openai-style-key"}

V2_REFERENCE = re.compile(r"backend[./\\]v2\b")


PY_DYNAMIC_IMPORT = re.compile(
    r"(?:importlib\.import_module|__import__)\s*\(\s*[\"']([^\"']+)"
)

TS_IMPORT_SPEC = re.compile(
    r"(?:\bimport\s+(?:type\s+)?(?:[^\"']*?\s+from\s+)?"
    r"|\bexport\s+(?:type\s+)?[^\"']*?\s+from\s+"
    r"|\bimport\s*\(\s*|\brequire\s*\(\s*)[\"']([^\"']+)[\"']"
)


def _python_import_parts(name, node):
    module = node.module or ""
    if node.level == 0:
        return module.split(".") if module else []
    base = posixpath.dirname(name).split("/")
    ascend = node.level - 1
    if ascend > len(base):
        return module.split(".") if module else []
    parts = base[:len(base) - ascend]
    return parts + (module.split(".") if module else [])


def _analyst_module(parts):
    return parts[:1] == ["analyst"] or parts[:2] == ["backend", "analyst"]


def python_boundary_violations(name, text):
    if not name.startswith("backend/shared/"):
        return []
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return []
    violations = []
    for node in ast.walk(tree):
        modules = []
        if isinstance(node, ast.Import):
            modules = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            parts = _python_import_parts(name, node)
            if node.module:
                base = ".".join(parts)
                modules = [base]
                if base == "backend":
                    modules.extend(f"backend.{alias.name}" for alias in node.names)
            else:
                modules = [".".join(parts + [alias.name]) for alias in node.names]
        for module in modules:
            if _analyst_module(module.split(".")):
                violations.append(
                    f"line {node.lineno}: shared layer imports analyst host code ({module}); "
                    "move shared logic into backend/shared or call it from the analyst layer")
    for match in PY_DYNAMIC_IMPORT.finditer(text):
        module = match.group(1)
        if _analyst_module(module.split(".")):
            violations.append(
                f"shared layer dynamically imports analyst host code ({module}); "
                "move shared logic into backend/shared or call it from the analyst layer")
    return violations


def _typescript_import_target(name, specifier):
    if specifier.startswith("backend/") or specifier.startswith("frontend/"):
        return specifier
    if specifier.startswith("@backend/"):
        return "backend/" + specifier[len("@backend/"):]
    if not specifier.startswith("."):
        return ""
    return posixpath.normpath(posixpath.join(posixpath.dirname(name), specifier))


def typescript_boundary_violations(name, text):
    violations = []
    for match in TS_IMPORT_SPEC.finditer(text):
        specifier = match.group(1)
        target = _typescript_import_target(name, specifier)
        if not target:
            continue
        if name.startswith("frontend/") and target.startswith("backend/"):
            violations.append(
                f"imports backend internals ({specifier}); keep the frontend on its public API contract")
        elif name.startswith("backend/shared/") and target.startswith("backend/analyst/"):
            violations.append(
                f"shared layer imports analyst host code ({specifier}); move shared logic downward")
    return violations


def import_boundary_violations(name, text):
    suffix = Path(name).suffix.lower()
    if suffix in (".py", ".pyi"):
        return python_boundary_violations(name, text)
    if suffix in (".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"):
        return typescript_boundary_violations(name, text)
    return []

IMPORT_SPELLING = re.compile(r"(?:from|import)\s+backend\.(?:shared|analyst|scripts)\b")
IMPORT_SPELLING_BASELINE = {
    "backend/analyst/tools/cba.py": 1,
    "backend/analyst/tools/core.py": 1,
    "backend/analyst/tools/league.py": 1,
    "backend/analyst/tools/matchup.py": 5,
    "backend/analyst/tools/player.py": 8,
    "backend/analyst/tools/rankings.py": 3,
    "backend/analyst/tools/spatial.py": 7,
    "backend/analyst/tools/team.py": 4,
    "backend/tests/test_cap_team_attribution.py": 1,
    "backend/tests/test_cap_tool_player_salary_redirect.py": 1,
    "backend/tests/test_cba_math_properties.py": 4,
    "backend/tests/test_clutch_league_board.py": 1,
    "backend/tests/test_combine_scope_note.py": 1,
    "backend/tests/test_component_coverage.py": 1,
    "backend/tests/test_contract_trade_math_properties.py": 2,
    "backend/tests/test_edge_case_resilience.py": 5,
    "backend/tests/test_games_missed.py": 1,
    "backend/tests/test_hist_pbp_seed.py": 3,
    "backend/tests/test_leaders_pergame_scope_note.py": 1,
    "backend/tests/test_leaders_season_totals_regular_only.py": 2,
    "backend/tests/test_lineup_guard.py": 1,
    "backend/tests/test_lineup_similarity_properties.py": 3,
    "backend/tests/test_lineup_sort_props.py": 1,
    "backend/tests/test_simulation_properties.py": 3,
    "backend/tests/test_sql_exec_shaping_props.py": 2,
    "backend/tests/test_sql_result_bytes.py": 2,
    "backend/tests/test_statistical_tool_properties.py": 3,
    "backend/tests/test_trade_assets_swaps.py": 1,
    "backend/tests/test_zone_formatting_properties.py": 3,
    "backend/tests/test_zone_tool_scope_notes.py": 3,
}

SELF_TEST_CASES = (
    ("secret-private-key", "secrets", "-----BEGIN RSA " + "YEK ETAVIRP"[::-1] + "-----\nMIIabc\n", 1),
    ("secret-aws-key", "secrets", "key = '" + "AKIA" + "OUIYTREWQWNBVCXZ"[::-1] + "'\n", 1),
    ("secret-aws-doc-example", "secrets", "key = '" + "AKIA" + "ELPMAXE7NNDOFSOI"[::-1] + "'\n", 0),
    ("secret-github-token", "secrets", "tok " + "phg"[::-1] + "_0123456789abcdef0123456789abcdef0123\n", 1),
    ("secret-slack", "secrets", "bxox"[::-1] + "-123456789012-abcdefghijkl\n", 1),
    ("secret-openai-style", "secrets", "ks"[::-1] + "-x9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz\n", 1),
    ("secret-openai-fake-key", "secrets", "ks"[::-1] + "-secret-must-not-leak\n", 0),
    ("secret-entropy-assignment", "secrets",
     'export API_KEY = "' + 'sA4pO5iU6yT7rE8wQ9xZ'[::-1] + '0kJ2hG2fD3s'[::-1] + '\n', 1),
    ("secret-placeholder-env", "secrets", 'api_key":"sk-..."\n', 0),
    ("secret-placeholder-example", "secrets",
     'PASSWORD = "your-password-here-example-xxxxxx"\n', 0),
    ("secret-short-value", "secrets", 'TOKEN = "abc123"\n', 0),
    ("secret-clean-code", "secrets", "def build_url(host):\n    return host\n", 0),
    ("pi-committed-internals", "pi", "backend/analyst/node_modules/@earendil-works/pi-mcp/dist/x.js", 1),
    ("pi-patch-file", "pi", "backend/analyst/patches/@earendil-works+pi-mcp+1.4.0.patch", 1),
    ("pi-vendored-fork", "pi", "vendor/pi-coding-agent/index.ts", 1),
    ("pi-clean-source", "pi", "backend/analyst/pi-runtime-policy.ts", 0),
    ("pi-file-protocol-dep", "pi-dep", '"@earendil-works/pi-mcp": "file:../pi-mcp"', 1),
    ("pi-semver-dep", "pi-dep", '"@earendil-works/pi-mcp": "1.4.0"', 0),
    ("pi-caret-dep", "pi-dep", '"@earendil-works/pi-mcp": "^1.4.0"', 0),
    ("v2-tracked-path", "v2path", "backend/v2/main.py", 1),
    ("v2-clean-path", "v2path", "backend/analyst/host.ts", 0),
    ("v2-python-import", "v2ref", "from backend.v2 import app\n", 1),
    ("v2-string-path", "v2ref", 'uvicorn backend/v2/main.py\nx = "backend/v2"\n', 1),
    ("v2-clean-import", "v2ref", "from backend.analyst import host\n", 0),
    ("spelling-backend-shared", "import-spelling", "from backend.shared.tools.league import x\n", 1),
    ("spelling-backend-analyst", "import-spelling", "import backend.analyst.tools\n", 1),
    ("spelling-canonical-shared", "import-spelling", "from shared.tools.league import x\n", 0),
    ("spelling-canonical-analyst", "import-spelling", "from analyst.tools import x\n", 0),
    ("spelling-nonimport-text", "import-spelling", 'path = "backend/shared/tools"\n', 0),
    ("boundary-python-shared-to-analyst", "import-boundary",
     ("backend/shared/tools/example.py", "from analyst.host import runtime\n"), 1),
    ("boundary-python-shared-canonical", "import-boundary",
     ("backend/shared/tools/example.py", "from shared.tools.league import x\n"), 0),
    ("boundary-frontend-relative-backend", "import-boundary",
     ("frontend/components/example.tsx", 'import host from "../../backend/analyst/host.js"\n'), 1),
    ("boundary-frontend-public-ui", "import-boundary",
     ("frontend/components/example.tsx", 'import { Button } from "./ui/button"\n'), 0),
)


def repository_files():
    try:
        result = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                                cwd=ROOT, capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError):
        return []
    return [name.replace("\\", "/") for name in result.stdout.splitlines()]


def excluded(relative):
    if any(part in EXCLUDED_DIRS for part in relative.parts[:-1]):
        return True
    for prefix in EXCLUDED_PREFIXES:
        if relative.parts[:len(prefix)] == prefix:
            return True
    return ".min." in relative.name


def binary_blob(text):
    return "\x00" in text[:8192]


def shannon_entropy(value):
    if not value:
        return 0.0
    counts = {}
    for char in value:
        counts[char] = counts.get(char, 0) + 1
    total = len(value)
    return -sum((count / total) * math.log2(count / total) for count in counts.values())


def placeholder(value):
    lowered = value.lower()
    if any(hint in lowered for hint in PLACEHOLDER_HINTS):
        return True
    return len(set(value)) <= 3


def secret_violations(text):
    count = 0
    count += len(PRIVATE_KEY_BLOCK.findall(text))
    for token_name, pattern in SECRET_TOKENS:
        for match in pattern.findall(text):
            if placeholder(match):
                continue
            if token_name in ENTROPY_GATED_TOKENS and shannon_entropy(match) < 4.0:
                continue
            count += 1
    for match in ASSIGNMENT.finditer(text):
        value = match.group(2)
        if placeholder(value):
            continue
        if shannon_entropy(value) >= 4.2:
            count += 1
    return count


def pi_path_violations(name):
    lowered = name.lower()
    if "node_modules/@earendil-works/" in lowered:
        return 1
    parts = Path(name).parts
    for index, part in enumerate(parts[:-1]):
        if part in ("patches", "patch") or part == "vendor":
            rest = "/".join(parts[index + 1:])
            if "earendil" in rest.lower() or rest.startswith("pi-"):
                return 1
    filename = parts[-1] if parts else ""
    if filename.endswith(".patch") and ("earendil" in filename.lower() or filename.startswith("pi-")):
        return 1
    if "vendor" in parts and any(bit.startswith("pi-") for bit in parts):
        return 1
    return 0


def pi_dependency_violations(text):
    count = 0
    for line in text.splitlines():
        if "@earendil-works/" not in line:
            continue
        match = re.search(r'"@earendil-works/[^"]+"\s*:\s*"([^"]+)"', line)
        if not match:
            continue
        spec = match.group(1)
        if not re.match(r"^[\^~]?\d+\.\d+\.\d+", spec):
            count += 1
    return count


def v2_path_violations(name):
    parts = Path(name).parts
    return 1 if len(parts) >= 2 and parts[0] == "backend" and parts[1] == "v2" else 0


def v2_reference_violations(text):
    return len(V2_REFERENCE.findall(text))


def import_spelling_violations(text):
    return len(IMPORT_SPELLING.findall(text))


def detect(kind, subject):
    if kind == "secrets":
        return secret_violations(subject)
    if kind == "pi":
        return pi_path_violations(subject)
    if kind == "pi-dep":
        return pi_dependency_violations(subject)
    if kind == "v2path":
        return v2_path_violations(subject)
    if kind == "import-spelling":
        return import_spelling_violations(subject)
    if kind == "import-boundary":
        name, text = subject
        return len(import_boundary_violations(name, text))
    return v2_reference_violations(subject)


def scan():
    violations = {}
    names = repository_files()
    scanner = SCRIPT.relative_to(ROOT).as_posix()
    for name in names:
        if name == scanner:
            continue
        relative = Path(name)
        pi_hits = pi_path_violations(name)
        if pi_hits:
            violations.setdefault(name, []).append(f"vendored or patched pi-* internals ({pi_hits})")
        v2_hits = v2_path_violations(name)
        if v2_hits:
            violations.setdefault(name, []).append("backend/v2 path reintroduced")
        if excluded(relative):
            continue
        path = ROOT / relative
        if not path.is_file():
            continue
        suffix = path.suffix.lower()
        name_lower = path.name.lower()
        textual = suffix in TEXT_SUFFIXES or name_lower.startswith(".env")
        if not textual:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if binary_blob(text):
            continue
        secrets = secret_violations(text)
        if secrets:
            violations.setdefault(name, []).append(f"possible committed secret(s) ({secrets})")
        if suffix in SOURCE_SUFFIXES:
            refs = v2_reference_violations(text)
            if refs:
                violations.setdefault(name, []).append(f"backend/v2 reference(s) ({refs})")
        if suffix in (".py", ".pyi"):
            spellings = import_spelling_violations(text)
            allowed = IMPORT_SPELLING_BASELINE.get(name, 0)
            if spellings > allowed:
                violations.setdefault(name, []).append(
                    f"losing backend.* import spelling(s) ({spellings}, baseline allows {allowed}); "
                    "use the canonical shared./analyst. spelling")
        if suffix in SOURCE_SUFFIXES:
            for reason in import_boundary_violations(name, text):
                violations.setdefault(name, []).append(f"architectural import boundary: {reason}")
        if path.name == "package.json":
            deps = pi_dependency_violations(text)
            if deps:
                violations.setdefault(name, []).append(f"non-registry pi-* dependency spec(s) ({deps})")
    return violations


def self_test():
    failures = []
    for name, kind, subject, expected in SELF_TEST_CASES:
        actual = detect(kind, subject)
        if (actual > 0) != (expected > 0):
            failures.append(f"{name}: expected {expected}, got {actual}")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} self-test case(s) failed")
        return 1
    print(f"PASS  {len(SELF_TEST_CASES)} self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    violations = scan()
    for name in sorted(violations):
        for reason in violations[name]:
            print(f"FAIL  {name}: {reason}")
    if violations:
        print(f"FAIL  {len(violations)} file(s) violate repo policy")
        return 1
    print("PASS  no committed secrets, pi-* internals untouched, no backend/v2 resurrection or import-boundary violations")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
