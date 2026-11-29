"""Range-sanity enforcement: fixture rows and pinned expectations in tests must
stay inside real NBA ranges, and minute-unit semantics differ per table — the
#1072 bug class (per-game MIN treated as total minutes)."""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

TESTS_DIR = Path(__file__).resolve().parent

PER_GAME_MINUTES_TABLES = {
    "silver_advanced", "silver_hist_player_seasons", "silver_boxscores",
}
TOTAL_MINUTES_TABLES = {
    "silver_leaders_pts", "silver_leaders_reb", "silver_leaders_ast",
}

IMPOSSIBLE = {
    "GP": (0, 85),
    "gp": (0, 85),
    "FG_PCT": (0.0, 1.0),
    "fg_pct": (0.0, 1.0),
    "FG3_PCT": (0.0, 1.0),
    "FT_PCT": (0.0, 1.0),
}


def _fixture_rows(src, table):
    out = []
    for m in re.finditer(r'CREATE TABLE ' + table + r'\s*\(([^)]*)\)', src):
        cols = [c.strip().split()[0].strip('"`') for c in m.group(1).split(',') if c.strip()]
        seg = src
        tuples_text = ''
        ins = re.compile(r'INSERT INTO ' + re.escape(m.group(1)) + r'\s+VALUES\s+', re.S)
        for mm in ins.finditer(seg):
            tail = seg[mm.end():mm.end() + 2000]
            depth = 0
            cut = 0
            for i, ch in enumerate(tail):
                if ch == '(': depth += 1
                if ch == ')': depth -= 1
                if depth == 0 and ch == ')' and i > 0 and tail[i-1] == ')':
                    cut = i + 1
                    break
                if depth < 0:
                    cut = i + 1
                    break
            tuples_text += ' ' + tail[:cut or 2000]
        for fm in re.finditer(r'return \[((?:[^\[\]]|\([^)]*\))*)\]', seg, re.S):
            tuples_text += ' ' + fm.group(1)
        for row in re.finditer(r'\(([^()]+)\)[,\s\]]', tuples_text):
            vals = [v.strip().strip("'\"") for v in row.group(1).split(',')]
            if len(vals) == len(cols):
                out.append(dict(zip(cols, vals)))
    return out


def test_percentage_and_gp_columns_stay_in_range():
    violations = []
    for tf in sorted(TESTS_DIR.glob('test_*.py')):
        if tf.name == 'test_fixture_range_sanity.py':
            continue
        src = tf.read_text()
        for m in re.finditer(r'CREATE TABLE (silver\w+)\s*\(', src):
            for row in _fixture_rows(src, m.group(1)):
                for col, (lo, hi) in IMPOSSIBLE.items():
                    if col in row:
                        try:
                            num = float(row[col])
                        except ValueError:
                            continue
                        assert lo <= num <= hi, (
                            f"{tf.name}: {m.group(1)}.{col}={num} outside "
                            f"[{lo}, {hi}] — fixture encodes impossible NBA values")
    assert not violations


def test_per_game_minutes_tables_fixture_minutes_are_per_game():
    for tf in sorted(TESTS_DIR.glob('test_*.py')):
        src = tf.read_text()
        for table in PER_GAME_MINUTES_TABLES:
            for row in _fixture_rows(src, table):
                for col in ("MIN", "min"):
                    if col in row:
                        try:
                            num = float(row[col])
                        except ValueError:
                            continue
                        assert num <= 48.0, (
                            f"{tf.name}: {table}.{col}={num} exceeds 48 — "
                            f"{table} carries per-game minutes in the real warehouse "
                            "(totals belong in MINUTES-style derivations); a fixture "
                            "with total-minute values here pins wrong unit semantics")


def test_ratings_regression_fixture_documents_units():
    src = (TESTS_DIR / 'test_player_ratings_minutes.py').read_text()
    rows = _fixture_rows(src, 'silver_advanced')
    assert rows, 'fixture rows missing'
    for row in rows:
        if row.get('GP') and row.get('MIN'):
            assert float(row['MIN']) <= 48.0
