import ast
from typing import Any

BLOCKED_IMPORT_ROOTS = frozenset({
    "subprocess",
    "ctypes",
    "multiprocessing",
    "socket",
    "requests",
    "urllib",
    "http",
})

_IMPORT_RULE = "network/process imports are unavailable in the sandbox"
_IMPORT_FIX = (
    "allowed imports: scipy, statsmodels, sklearn, matplotlib, duckdb, "
    "polars, json, pathlib + stdlib"
)


def _blocked_root(name: str) -> str | None:
    root = name.split(".", 1)[0]
    return root if root in BLOCKED_IMPORT_ROOTS else None


def _line_text(code_lines: list[str], lineno: int) -> str:
    if 1 <= lineno <= len(code_lines):
        return code_lines[lineno - 1].strip()[:200]
    return ""


def _violation(code_lines: list[str], lineno: int) -> dict[str, Any]:
    return {
        "line": lineno,
        "rule": _IMPORT_RULE,
        "fix": _IMPORT_FIX,
        "code": _line_text(code_lines, lineno),
    }


def _constant_blocked_import(
        node: ast.AST,
        importlib_names: set[str],
        import_module_names: set[str],
        ) -> str | None:
    if not isinstance(node, ast.Call) or not node.args:
        return None
    first = node.args[0]
    if not isinstance(first, ast.Constant) or not isinstance(first.value, str):
        return None
    blocked = _blocked_root(first.value)
    if blocked is None:
        return None
    func = node.func
    if isinstance(func, ast.Name) and func.id == "__import__":
        return first.value
    if isinstance(func, ast.Name) and func.id in import_module_names:
        return first.value
    if (
        isinstance(func, ast.Attribute)
        and func.attr == "import_module"
        and isinstance(func.value, ast.Name)
        and func.value.id in importlib_names
    ):
        return first.value
    return None


def _importlib_aliases(tree: ast.AST) -> tuple[set[str], set[str]]:
    importlib_names = {"importlib"}
    import_module_names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "importlib":
                    importlib_names.add(alias.asname or "importlib")
        elif isinstance(node, ast.ImportFrom) and node.module == "importlib":
            for alias in node.names:
                if alias.name == "import_module":
                    import_module_names.add(alias.asname or alias.name)
    return importlib_names, import_module_names


def ast_import_violations(code: str) -> list[dict[str, Any]]:
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return []
    code_lines = code.split("\n")
    violations: list[dict[str, Any]] = []
    seen: set[tuple[int, str]] = set()
    importlib_names, import_module_names = _importlib_aliases(tree)

    def add(node: ast.AST) -> None:
        lineno = int(getattr(node, "lineno", 1) or 1)
        key = (lineno, _IMPORT_RULE)
        if key not in seen:
            seen.add(key)
            violations.append(_violation(code_lines, lineno))

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            if any(_blocked_root(alias.name) for alias in node.names):
                add(node)
        elif isinstance(node, ast.ImportFrom):
            if node.module and _blocked_root(node.module):
                add(node)
        elif _constant_blocked_import(node, importlib_names, import_module_names):
            add(node)
    return violations
