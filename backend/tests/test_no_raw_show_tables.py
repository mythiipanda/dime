import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "shared"

ALLOWED = {
    "tools/league/_helpers.py",
    "store/schema.py",
    "store/chat_runs.py",
    "coverage.py",
    "tools/shared.py",
    "tools/_core.py",
}

PATTERN = re.compile(r'\.execute\(\s*["\']SHOW TABLES["\']')


def test_no_new_raw_show_tables_call_sites():
    offenders = []
    for path in sorted(ROOT.rglob("*.py")):
        if "__pycache__" in str(path):
            continue
        rel = path.relative_to(ROOT).as_posix()
        if rel in ALLOWED:
            continue
        src = path.read_text()
        in_string = False
        for match in PATTERN.finditer(src):
            line = src[:match.start()].count("\n") + 1
            offenders.append(f"{rel}:{line}")
    assert not offenders, (
        "raw SHOW TABLES execution outside the freshness-keyed "
        "_warehouse_tables helper: " + ", ".join(offenders)
    )
