import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "design_lint.py"


def run_lint(*args):
    return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True)


def test_design_lint_self_test():
    result = run_lint("--self-test")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "PASS" in result.stdout


def test_design_lint_has_no_new_repo_violations():
    result = run_lint()
    assert result.returncode == 0, result.stdout + result.stderr
    assert "no new design-system violations" in result.stdout


def test_every_rule_names_a_fix():
    import importlib.util
    spec = importlib.util.spec_from_file_location("design_lint", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert {name for name, _ in module.RULES} == set(module.RULE_FIXES)
    assert all("use" in fix or "do not" in fix for fix in module.RULE_FIXES.values())


def test_parenthesized_issue_numbers_are_not_hex_colors():
    import importlib.util
    spec = importlib.util.spec_from_file_location("design_lint", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    pattern = dict(module.RULES)["raw-hex-color"]
    line = 'assert.ok(rowWrapper.className.includes("flex"), "track sits inside a row-flex wrapper (#2177)")'
    match = pattern.search(line)
    assert match is not None
    assert module.issue_reference(line, match)
