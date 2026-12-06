import csv
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).with_name("inventory.tsv")
EXCLUDE = {".git", "node_modules", ".venv", ".next", "dist", "build", "__pycache__"}

MECHANICAL = re.compile(r"\b(always|never|do not|don't|must|no new|no literal|use|run|branch from|target|commit|remove|delete|keep|pass|enforce|reject)\b", re.I)
CODEISH = re.compile(r"`[^`]+`|--?[a-z][a-z0-9-]*|\b(npm|node|python|pytest|SELECT|FROM|WHERE|JOIN|GROUP BY|CREATE|INSERT|kind:|schema|artifact|column|table|file|directory|path|script|package|TypeScript|DuckDB|SQLite|MCP|SSE|OpenAPI)\b", re.I)
JUDGMENT = re.compile(r"\b(prefer|meaningful|honest|defensible|calm|precise|restrained|expensive|useful|strongest|caveat|uncertainty|judgment|interpret|explain|weigh|decision|quality|clarity|confidence|limitation|sample|outlier|bias|context|basketball|analyst|front-office|truthful|evidence-led)\b", re.I)
OPERATIONAL = re.compile(r"\b(secret|credential|production|security|approval|merge|force-push|concurrent|ownership|provider quota|paid|held-out|warehouse frozen|live endpoint|rate limit)\b", re.I)


def files():
    found = []
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in EXCLUDE]
        for name in names:
            if name.endswith((".md", ".mdc")) and "agent-text-audit" not in Path(base).parts:
                path = Path(base) / name
                found.append(path.relative_to(ROOT).as_posix())
    return sorted(found)


def extract_markdown(text):
    rows = []
    paragraph = []
    start = 0
    in_code = False

    def flush(end):
        nonlocal paragraph, start
        if paragraph:
            rows.append((start, end, "paragraph", " ".join(x.strip() for x in paragraph)))
            paragraph = []

    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        if stripped.startswith("```"):
            flush(number - 1)
            in_code = not in_code
            continue
        if in_code:
            if stripped:
                rows.append((number, number, "code", stripped))
            continue
        if not stripped:
            flush(number - 1)
            continue
        if stripped.startswith("#"):
            flush(number - 1)
            continue
        bullet = re.match(r"(?:[-*+]|\d+[.)])\s+(.*)", stripped)
        table = stripped.startswith("|") and stripped.endswith("|")
        if bullet or table:
            flush(number - 1)
            rows.append((number, number, "bullet" if bullet else "table-row", bullet.group(1) if bullet else stripped))
            continue
        if not paragraph:
            start = number
        paragraph.append(line)
    flush(len(text.splitlines()))
    return rows


def extract_runtime_prompt():
    path = ROOT / "backend/analyst/runtime.ts"
    text = path.read_text(encoding="utf-8")
    start = text.index("function systemPrompt(): string {")
    end = text.index("\nfunction discoverSkillDirs", start)
    section = text[start:end]
    rows = []
    offset = text[:start].count("\n") + 1
    for number, line in enumerate(section.splitlines(), offset):
        match = re.search(r'"(.*)",?\s*$', line.strip())
        if match and len(match.group(1)) > 25:
            rows.append((number, number, "prompt-line", match.group(1).replace('\\"', '"')))
    return rows


def classify(path, kind, claim):
    lower = claim.lower()
    if len(claim) < 25 or claim == "@AGENTS.md":
        return "restates-code-or-types", "pointer or boilerplate"
    if path.startswith("backend/analyst/skills/visual-artifacts") and ("schema" in lower or "kind" in lower or "{" in claim):
        return "restates-code-or-types", "duplicates typed submit_answer artifact contract"
    if path.startswith("backend/analyst/skills/warehouse-guide") or path.startswith("backend/analyst/skills/tool-routing-detail"):
        return "restates-code-or-types", "duplicates warehouse schema, tool schema, or tool inventory"
    if OPERATIONAL.search(claim):
        return "mechanically-enforceable", "policy can be checked by CI, permissions, or branch rules; keep until that check exists"
    if path.startswith(("DESIGN.md", "frontend/AGENTS.md", "frontend/PATTERNS.md")) and MECHANICAL.search(claim):
        return "mechanically-enforceable", "frontend design constraint can be linted or component-tested"
    if "no new code comments" in lower or "zero restating comments" in lower:
        return "restates-code-or-types", "already enforced by backend/scripts/no_comments.py"
    if MECHANICAL.search(claim) and any(word in lower for word in ["color", "font", "radius", "shadow", "icon", "sparkles", "base ui", "radix", "component", "tailwind", "token", "comment", "secret", "branch", "commit", "test", "typecheck"]):
        return "mechanically-enforceable", "static lint, compiler, CI, or test can enforce it"
    if CODEISH.search(claim) and not JUDGMENT.search(claim):
        return "restates-code-or-types", "declares implementation, command, schema, or API shape visible in code"
    if JUDGMENT.search(claim):
        return "irreducible-judgment", "requires analyst, design, or evidentiary judgment"
    if kind == "code":
        return "restates-code-or-types", "example duplicates executable SQL or API syntax"
    return "irreducible-judgment", "domain knowledge or operating judgment not reducible to a deterministic check"


def main():
    records = []
    for rel in files():
        text = (ROOT / rel).read_text(encoding="utf-8", errors="replace")
        for start, end, kind, claim in extract_markdown(text):
            category, reason = classify(rel, kind, claim)
            records.append({"file": rel, "file_bytes": len(text.encode()), "lines": f"{start}-{end}", "kind": kind, "bytes": len(claim.encode()), "category": category, "reason": reason, "claim": re.sub(r"\s+", " ", claim)})
    runtime_rows = extract_runtime_prompt()
    runtime_text = (ROOT / "backend/analyst/runtime.ts").read_text(encoding="utf-8")
    runtime_start = runtime_text.index("function systemPrompt(): string {")
    runtime_end = runtime_text.index("\nfunction discoverSkillDirs", runtime_start)
    runtime_bytes = runtime_end - runtime_start
    for start, end, kind, claim in runtime_rows:
        category, reason = classify("backend/analyst/runtime.ts", kind, claim)
        records.append({"file": "backend/analyst/runtime.ts::systemPrompt", "file_bytes": runtime_bytes, "lines": f"{start}-{end}", "kind": kind, "bytes": len(claim.encode()), "category": category, "reason": reason, "claim": re.sub(r"\s+", " ", claim)})
    with OUT.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["file", "file_bytes", "lines", "kind", "bytes", "category", "reason", "claim"], delimiter="\t")
        writer.writeheader()
        writer.writerows(records)
    print(f"wrote {OUT} rows={len(records)} bytes={sum(r['bytes'] for r in records)}")


if __name__ == "__main__":
    main()
