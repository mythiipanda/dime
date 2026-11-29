import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GUIDE = ROOT / "analyst" / "skills" / "warehouse-guide" / "SKILL.md"
INVENTORY = ROOT / "tests" / "warehouse_table_inventory.json"


def guide_row_tables():
    text = GUIDE.read_text()
    covered = set()
    for match in re.finditer(r"^\| ([^|]+)\|", text, re.M):
        first_cell = match.group(1)
        covered.update(re.findall(r"`(silver_[a-z0-9_]+|gold_[a-z0-9_]+)`", first_cell))
    return covered


def test_every_warehouse_table_has_a_guide_row():
    inventory = json.loads(INVENTORY.read_text())["tables"]
    covered = guide_row_tables()
    missing = [t for t in inventory if t not in covered]
    assert not missing, (
        "warehouse tables missing a warehouse-guide row (grain, keys, "
        "season encoding, units): " + ", ".join(missing)
        + " — when adding or renaming warehouse tables, regenerate the "
        "inventory: backend/.venv/bin/python scripts/write_warehouse_table_inventory.py")


def test_guide_rows_stay_terse():
    text = GUIDE.read_text()
    long_rows = []
    for line in text.splitlines():
        if line.startswith("| `silver_") or line.startswith("| `gold_"):
            if len(line) > 1400:
                long_rows.append(line[:60])
    assert not long_rows, f"guide rows over 1400 chars hurt the token budget: {long_rows}"
