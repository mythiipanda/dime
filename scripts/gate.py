import ast
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASELINE_PATH = ROOT / "scripts" / "gate_baseline.json"
SOURCE_SUFFIXES = {".py", ".ts", ".tsx"}
EXCLUDED_PARTS = {"node_modules", "dist", ".next", "__pycache__", "test", "tests", "e2e"}
MAX_FILE_LOC = 1000
MAX_FUNCTION_LINES = 150
MAX_LINE_LENGTH = 1400
LINE_LENGTH_SURFACES = (
    "backend/analyst/runtime.ts",
    "backend/analyst/routing-prompt.generated.ts",
    "backend/analyst/routing-catalog.json",
    "backend/analyst/skills/tool-routing-detail/SKILL.md",
    "backend/analyst/skills/warehouse-guide/SKILL.md",
)


def tracked_files():
    out = subprocess.check_output(["git", "ls-files"], cwd=ROOT, text=True)
    files = []
    for name in out.splitlines():
        path = ROOT / name
        parts = set(path.parts)
        if name.startswith("site/"):
            continue
        if path.suffix in SOURCE_SUFFIXES and not (parts & EXCLUDED_PARTS):
            if name.endswith(('.test.ts', '.test.tsx', '.test.mjs')) or '/fixtures/' in name:
                continue
            files.append(name)
    return files


def line_count(path: Path) -> int:
    return len(path.read_text(errors="ignore").splitlines())


def python_functions(path: Path):
    try:
        tree = ast.parse(path.read_text(errors="ignore"))
    except SyntaxError:
        return []
    rows = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.end_lineno:
            rows.append((node.name, node.lineno, node.end_lineno - node.lineno + 1))
    return rows


def ts_functions(path: Path):
    lines = path.read_text(errors="ignore").splitlines()
    rows = []
    pattern = re.compile(r"\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)|\s*(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(")
    for i, line in enumerate(lines):
        match = pattern.match(line)
        if not match:
            continue
        depth = 0
        started = False
        end = i
        for j in range(i, min(len(lines), i + 1500)):
            depth += lines[j].count("{") - lines[j].count("}")
            if "{" in lines[j]:
                started = True
            if started and depth <= 0:
                end = j
                break
        rows.append((match.group(1) or match.group(2), i + 1, end - i + 1))
    return rows


def function_rows():
    rows = {}
    for name in tracked_files():
        path = ROOT / name
        funcs = python_functions(path) if path.suffix == ".py" else ts_functions(path)
        rows[name] = {fn: lines for fn, _line, lines in funcs if lines > MAX_FUNCTION_LINES}
    return rows


def load_baseline():
    return json.loads(BASELINE_PATH.read_text())


def check_sizes(baseline):
    failures = []
    current_files = {name: line_count(ROOT / name) for name in tracked_files()}
    base_files = baseline["files"]
    for name, count in sorted(current_files.items()):
        if count <= MAX_FILE_LOC:
            continue
        base = base_files.get(name)
        if base is None:
            failures.append(f"{name}: {count} LOC is a new file-size violation; split it or keep new source under {MAX_FILE_LOC} LOC")
        elif count > base:
            failures.append(f"{name}: {count} LOC grew from the ratchet baseline {base}; shrink it instead of adding to the god-file")
    current_funcs = function_rows()
    base_funcs = baseline["functions"]
    for name, funcs in sorted(current_funcs.items()):
        for fn, count in sorted(funcs.items()):
            base = base_funcs.get(name, {}).get(fn)
            if base is None:
                failures.append(f"{name}:{fn}: {count} lines is a new function-size violation; extract named units under {MAX_FUNCTION_LINES} lines")
            elif count > base:
                failures.append(f"{name}:{fn}: {count} lines grew from the ratchet baseline {base}; extract before adding")
    return failures


def team_array_violations():
    failures = []
    abbrs = r'"ATL"|"BOS"|"BKN"|"CHA"|"CHI"|"CLE"|"DAL"|"DEN"|"DET"|"GSW"|"HOU"|"IND"|"LAC"|"LAL"|"MEM"|"MIA"|"MIL"|"MIN"|"NOP"|"NYK"|"OKC"|"ORL"|"PHI"|"PHX"|"POR"|"SAC"|"SAS"|"TOR"|"UTA"|"WAS"'
    pattern = re.compile(r"(?:const\s+\w*(?:TEAM|Team)\w*\s*=\s*)?\[[^\]]*(?:" + abbrs + r")[^\]]*\]", re.S)
    allowed = {"frontend/lib/teams.ts"}
    for path in (ROOT / "frontend").rglob("*.ts*"):
        if not path.is_file():
            continue
        if "node_modules" in path.parts:
            continue
        rel = path.relative_to(ROOT).as_posix()
        if rel in allowed or ".test." in rel:
            continue
        text = path.read_text(errors="ignore")
        for match in pattern.finditer(text):
            if sum(team in match.group(0) for team in ['"ATL"', '"BOS"', '"NYK"', '"WAS"']) >= 3:
                failures.append(f"{rel}: hardcoded NBA team array; import NBA_TEAM_ABBRS or nbaTeams from frontend/lib/teams.ts")
    return failures


def databar_violations():
    failures = []
    for path in (ROOT / "frontend" / "components").rglob("*.tsx"):
        rel = path.relative_to(ROOT).as_posix()
        if rel == "frontend/components/ds/DataBar.tsx" or ".test." in rel:
            continue
        text = path.read_text(errors="ignore")
        if re.search(r"(?:function|const)\s+DataBar\b", text):
            failures.append(f"{rel}: local DataBar implementation; use or extend components/ds/DataBar.tsx")
    return failures


def warehouse_guide_violations():
    path = ROOT / "backend/analyst/skills/warehouse-guide/SKILL.md"
    rows = {}
    failures = []
    for lineno, line in enumerate(path.read_text().splitlines(), 1):
        match = re.match(r"\|\s*`([^`]+)`\s*\|", line)
        if not match:
            continue
        for table in match.group(1).split(" / "):
            table = table.strip()
            if table in rows:
                failures.append(f"warehouse-guide:{lineno}: duplicate table row for {table}; first row is line {rows[table]} — keep one canonical contract")
            rows.setdefault(table, lineno)
    return failures


def long_line_failure(name, text, allowed):
    lines = text.splitlines()
    longest = max((len(line) for line in lines), default=0)
    if longest <= allowed:
        return None
    return f"{name}: longest line is {longest} chars, above the line-length ratchet allowance {allowed}; split generated source or lower the baseline only by shrinking the content"


def line_length_violations(baseline_data):
    failures = []
    baseline = baseline_data["max_line_lengths"]
    for name in LINE_LENGTH_SURFACES:
        path = ROOT / name
        failure = long_line_failure(name, path.read_text(errors="ignore"), baseline.get(name, MAX_LINE_LENGTH))
        if failure:
            failures.append(failure)
    return failures


def main():
    baseline_data = load_baseline()
    failures = []
    failures.extend(check_sizes(baseline_data))
    failures.extend(team_array_violations())
    failures.extend(databar_violations())
    failures.extend(warehouse_guide_violations())
    failures.extend(line_length_violations(baseline_data))
    if failures:
        print("repo gate failed:")
        for failure in failures:
            print(" -", failure)
        return 1
    print("repo gate passed: size and line-length ratchets, canonical UI primitives, and warehouse-guide contracts are clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
