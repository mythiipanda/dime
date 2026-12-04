import ast
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHARED = ROOT / "backend" / "shared"

KNOWN_LIVE: set[str] = set()


def defined_functions(path: Path) -> list[str]:
    tree = ast.parse(path.read_text())
    out = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            out.append(node.name)
    return out


def referenced_elsewhere(name: str, defining_file: Path) -> bool:
    hits = subprocess.run(
        ["grep", "-rn", name, str(ROOT / "backend"), "--include=*.py", "--include=*.ts", "--include=*.tsx"],
        capture_output=True, text=True).stdout.strip().splitlines()
    for line in hits:
        file_part = line.split(":", 1)[0]
        try:
            same = Path(file_part).resolve() == defining_file.resolve()
        except OSError:
            same = False
        if not same:
            return True
    own_hits = [line for line in hits if line.split(":", 1)[0].endswith(defining_file.name)]
    return len(own_hits) > 1


def is_fixture(tree: ast.AST, node: ast.FunctionDef) -> bool:
    for dec in node.decorator_list:
        text = ast.unparse(dec)
        if "fixture" in text:
            return True
    return False


def scan_test_helpers() -> list[str]:
    dead = []
    tests_dir = ROOT / "backend" / "tests"
    for path in sorted(tests_dir.glob("test_*.py")):
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            if not node.name.startswith("_") or (node.name.startswith("__") and node.name.endswith("__")):
                continue
            if is_fixture(tree, node):
                continue
            if path.read_text().count(node.name) <= 1:
                dead.append(f"{path.relative_to(ROOT)}:{node.name}")
    return dead


def scan() -> list[str]:
    dead = []
    for path in sorted(SHARED.rglob("*.py")):
        if "__pycache__" in str(path):
            continue
        for name in defined_functions(path):
            if name in KNOWN_LIVE:
                continue
            if not referenced_elsewhere(name, path):
                dead.append(f"{path.relative_to(ROOT)}:{name}")
    dead.extend(scan_test_helpers())
    return dead


def main() -> int:
    dead = scan()
    if dead:
        print("provably-dead shared functions:")
        for item in dead:
            print(" ", item)
        return 1
    print("deadcode scan clean: every public shared function is referenced")
    return 0


if __name__ == "__main__":
    sys.exit(main())
