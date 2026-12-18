import re
from pathlib import Path

BRIEFINGS = Path(__file__).resolve().parent.parent / "shared" / "tools" / "league" / "briefings.py"


def test_freshness_rules_keys_are_unique():
    keys = re.findall(r'^\s+"(silver_[a-z_0-9]+)":', BRIEFINGS.read_text(), re.M)
    dupes = sorted({k for k in keys if keys.count(k) > 1})
    assert not dupes, f"FRESHNESS_RULES has duplicate keys (last-wins hides intent): {dupes}"
