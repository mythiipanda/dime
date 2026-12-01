import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BIG_TABLES = ("silver_hist_pbp", "silver_playtypes", "silver_hustle_player")
SELECTIVE = re.compile(
    r"(?i)(_season\s*=|season\s*=|game_id\s*=|GAME_ID\s*=|player_id\s*=|PLAYER_ID\s*=|team\s*=|TEAM\s*=|LIMIT\s+\d)")


def _sql_statements(text):
    for match in re.finditer(r'(?i)(SELECT\s+[^"\']*?FROM\s+(silver_hist_pbp|silver_playtypes|silver_hustle_player)[^"\']*)', text):
        yield match.group(1)


def test_no_unfiltered_big_table_scans_in_tools():
    offenders = []
    for path in sorted((ROOT / "shared" / "tools").rglob("*.py")):
        for stmt in _sql_statements(path.read_text()):
            if not SELECTIVE.search(stmt):
                offenders.append(f"{path.name}: {stmt[:90]}")
    assert not offenders, (
        "unfiltered scans on big scouting tables — add a season/game/player "
        "selective filter:\n" + "\n".join(offenders))


def test_possession_log_carries_game_filter():
    src = (ROOT / "shared" / "tools" / "possessions.py").read_text()
    assert 'read_frame(_TABLE, "game_id = ?"' in src
