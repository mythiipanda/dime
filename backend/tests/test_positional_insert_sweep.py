import re
from pathlib import Path

KEYED_TABLES = ("silver_contract_overrides", "leaderboard_snapshots",
                "silver_salaries", "silver_contracts", "silver_cap_players")
SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
SHARED = Path(__file__).resolve().parent.parent / "shared"


def test_no_positional_inserts_into_keyed_tables():
    offenders = []
    for base in (SCRIPTS, SHARED):
        for path in sorted(base.rglob("*.py")):
            for i, line in enumerate(path.read_text().splitlines(), 1):
                for table in KEYED_TABLES:
                    if re.search(rf"INSERT\s+INTO\s+{table}\s+VALUES", line, re.I):
                        offenders.append(f"{path.name}:{i}")
    assert not offenders, (
        "positional INSERTs into PLAYER_KEY-carrying tables break when the "
        "key backfill adds a column — use named-column inserts:\n"
        + "\n".join(offenders))


def test_contract_overrides_insert_is_named():
    src = (SCRIPTS / "contract_overrides.py").read_text()
    assert "INSERT INTO" in src and "(player, team, season, kind" in src
