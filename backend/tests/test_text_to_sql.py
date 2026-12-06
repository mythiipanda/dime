import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league import _describe_warehouse_schema


def _leaders_cols():
    cols = [f"C{i}" for i in range(32)]
    cols[0] = "PLAYER_ID"
    cols[20] = "STL"
    cols[21] = "BLK"
    cols[24] = "PTS"
    return cols


def test_schema_description_keeps_late_leader_columns():
    out = _describe_warehouse_schema({"silver_leaders_stl": _leaders_cols()})
    assert "STL" in out
    assert "BLK" in out
    assert "PTS" in out


def test_schema_description_truncates_wide_tables():
    wide = [f"C{i}" for i in range(60)]
    out = _describe_warehouse_schema({"wide_table": wide})
    parts = out.split(": ", 1)[1].split(", ")
    assert len(parts) == 40
    assert "C39" in out
    assert "C59" not in out
    assert "schema truncated: showing 40 of 60 columns; 20 omitted" in out
