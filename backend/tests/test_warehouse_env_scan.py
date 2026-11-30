import re
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"


def _warehouse_arg_blocks():
    blocks = {}
    for script in sorted(SCRIPTS_DIR.glob("*.py")):
        src = script.read_text(errors="ignore")
        for m in re.finditer(r'add_argument\(\s*["\']--warehouse["\']', src):
            start = m.start()
            depth = 0
            end = start
            for i, ch in enumerate(src[start:], start):
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                    if depth == 0:
                        end = i + 1
                        break
            blocks.setdefault(script.name, []).append(src[start:end])
    return blocks


def test_warehouse_arg_always_honors_dime_warehouse_env():
    violations = []
    for name, blocks in _warehouse_arg_blocks().items():
        for block in blocks:
            if "required" in block and "default" not in block:
                continue
            if "DIME_WAREHOUSE" not in block:
                violations.append(f"{name}: {block[:120]}")
    assert not violations, (
        "every --warehouse argparse default must honor the DIME_WAREHOUSE "
        "env override (the #1304 regression class — chain writes silently "
        "landed in the wrong warehouse file). Either require the argument "
        "explicitly or use os.environ.get(\"DIME_WAREHOUSE\") or <default>. "
        f"Violations: {violations}")


def test_store_central_default_honors_env():
    src = (Path(__file__).resolve().parent.parent
           / "shared" / "store" / "__init__.py").read_text()
    assert 'os.environ.get("DIME_WAREHOUSE")' in src
