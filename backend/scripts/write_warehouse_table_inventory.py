import json
import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "warehouse_table_inventory.json"
WAREHOUSE = ROOT / "data" / "warehouse.duckdb"


def main():
    con = duckdb.connect(str(WAREHOUSE), read_only=True)
    try:
        tables = sorted(
            row[0]
            for row in con.execute("SHOW TABLES").fetchall()
            if row[0].startswith(("silver_", "gold_"))
        )
    finally:
        con.close()
    OUT.write_text(json.dumps({"tables": tables}, indent=1) + "\n")
    print(f"wrote {OUT} ({len(tables)} tables)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
