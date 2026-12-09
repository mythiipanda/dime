import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]

TELL_PATTERNS = [
    ("not-x-but-y", re.compile(r"\bnot (just|only|merely)\b[^.]{0,80}\bbut\b", re.I)),
    ("throat-clearing", re.compile(r"^(great question|certainly|sure thing|to answer (this|your)|let's (dive|explore|dig)|it's worth noting|interestingly)[,!.\s]", re.I | re.M)),
    ("filler-transition", re.compile(r"^(moreover|furthermore|additionally|in addition)[,]", re.I | re.M)),
    ("inflated-significance", re.compile(r"\b(crucial|pivotal|paramount|indispensable|game-chang\w+|a testament to)\b", re.I)),
    ("sales-language", re.compile(r"\b(unlock|supercharge|elevate|empower|seamless|cutting-edge|leverage)\w*\b", re.I)),
    ("slop-vocab", re.compile(r"\b(delve|utilize|tapestry|showcase|in today's|landscape of)\b", re.I)),
    ("vague-connection", re.compile(r"\bthis (highlights|underscores|demonstrates|reflects|showcases) the\b", re.I)),
    ("announcing-coverage", re.compile(r"\b(this (post|article|answer|memo) (will|covers)|we will (explore|cover|examine)|let's break down)\b", re.I)),
    ("chatbot-residue", re.compile(r"\b(as an ai|i hope this helps|feel free to ask|let me know if you)\b", re.I)),
    ("borrowed-authority", re.compile(r"\b(experts? (say|agree)|studies show|it is widely (known|accepted))\b", re.I)),
    ("sayings-deep", re.compile(r"\bthe \w+ is the \w+ of \w+\b", re.I)),
]

RATE_PATTERNS = [
    ("em-dash", re.compile(r"—|--\s"), 2),
    ("rule-of-three", re.compile(r"\b\w+(?:ly)?,\s+\w+(?:ly)?,\s+and\s+\w+(?:ly)?\b", re.I), 4),
    ("ing-clauses", re.compile(r",\s+\w+ing\b", re.I), 6),
    ("boldface", re.compile(r"\*\*[^*]+\*\*"), 3),
]

HYPE_VOCAB = re.compile(
    r"(?<![.\w])(revolutionary|powerful|seamless\w*|robust|blazing|supercharge\w*|unleash\w*|"
    r"unlock\w*|game-chang\w*|cutting-edge|next-generation|world-class|best-in-class)\b", re.I)
HEDGE_VOCAB = re.compile(r"(?<![.\w])(just|simply)\b", re.I)
SALES_VOCAB = re.compile(r"(?<![.\w])(delve|utilize|tapestry|showcase\w*|empower\w*)\b", re.I)
EXCLAMATION = re.compile(r"(?<![\[!])!(?![=~-])")
FENCED_BLOCK = re.compile(r"```.*?```", re.S)
INLINE_CODE = re.compile(r"`[^`\n]*`")
HTML_COMMENT = re.compile(r"<!--.*?-->", re.S)

VOCAB_RULES = (
    ("hype-vocab", HYPE_VOCAB),
    ("hedge-vocab", HEDGE_VOCAB),
    ("sales-vocab", SALES_VOCAB),
)

EXCLUDED_DIRS = {"node_modules", ".next", "dist", "out", "coverage", "__pycache__", ".git"}
EXCLUDED_PREFIXES = (("backend", "data"), (".devin",))
EXEMPT_FILES = {
    "DESIGN.md",
    "backend/scripts/prose_lint.py",
    "backend/tests/test_prose_lint.py",
    "backend/analyst/skills/prose-craft/SKILL.md",
    "backend/analyst/verify-ask-coverage.ts",
}
MARKDOWN_SUFFIXES = {".md", ".mdx"}
CODE_SUFFIXES = {".ts", ".tsx"}
PYTHON_TOOL_PREFIXES = (("backend", "shared", "tools"), ("backend", "analyst", "tools"))
COMMENT_LINE = re.compile(r"^\s*(//|/\*|\*|#)")

SELF_TEST_CASES = (
    ("hype-vocab", ".md", "This seamless workflow is revolutionary.\n"),
    ("hedge-vocab", ".md", "Renounce him and they are simply a max-slot team.\n"),
    ("hedge-vocab", ".tsx", 'const label = "Or just explore the workbench";\n'),
    ("sales-vocab", ".md", "The platform empowers analysts at every step.\n"),
    ("exclamation-in-prose", ".md", "Brooklyn can open real space!\n"),
    ("not-x-but-y", ".md", "It's not just scoring, but winning.\n"),
    ("clean-prose", ".md", "Brooklyn can open about $47M in space. The catch is Cam Thomas.\n"),
    ("identifier-unlock", ".py", "file_lock.unlock(handle)\nst.just\n"),
    ("fenced-code-exempt", ".md", "Text.\n```\njust unlock simply\n```\n"),
    ("inline-code-exempt", ".md", "Use `st.just` for constants.\n"),
)


def lint_text(text, path):
    findings = []
    for name, rx in TELL_PATTERNS:
        for m in rx.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            findings.append((path, line, name, m.group(0)[:60]))
    for name, rx, threshold in RATE_PATTERNS:
        hits = list(rx.finditer(text))
        if len(hits) > threshold:
            findings.append((path, 0, name + "-density", f"{len(hits)} occurrences exceeds {threshold}"))
    return findings


def repository_files():
    result = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                            cwd=ROOT, capture_output=True, text=True, check=True)
    return [name.replace("\\", "/") for name in result.stdout.splitlines()]


def in_scope(name):
    path = Path(name)
    if name in EXEMPT_FILES:
        return False
    if any(part in EXCLUDED_DIRS for part in path.parts):
        return False
    for prefix in EXCLUDED_PREFIXES:
        if path.parts[:len(prefix)] == prefix:
            return False
    suffix = path.suffix.lower()
    if suffix in MARKDOWN_SUFFIXES:
        return True
    if suffix in CODE_SUFFIXES and (name.split("/")[0] in ("frontend", "site") or name.startswith("backend/analyst/")):
        return ".test." not in name and "/tests/" not in name
    if suffix == ".py":
        for prefix in PYTHON_TOOL_PREFIXES:
            if path.parts[:len(prefix)] == prefix:
                return True
    return False


def blank(match):
    return "\n" * match.group(0).count("\n")


def strip_markdown(text):
    text = FENCED_BLOCK.sub(blank, text)
    text = HTML_COMMENT.sub(blank, text)
    return INLINE_CODE.sub("", text)


def scan_text(text, suffix):
    markdown = suffix in MARKDOWN_SUFFIXES
    if markdown:
        text = strip_markdown(text)
    numbered = []
    for number, line in enumerate(text.splitlines(), 1):
        if not markdown and COMMENT_LINE.match(line):
            continue
        numbered.append((number, line))
    findings = []
    for number, line in numbered:
        for rule, rx in VOCAB_RULES:
            for m in rx.finditer(line):
                findings.append((number, rule, m.group(0)))
        if markdown:
            for m in EXCLAMATION.finditer(line):
                findings.append((number, "exclamation-in-prose", m.group(0)))
    if markdown:
        offsets = []
        body_parts = []
        cursor = 0
        for number, line in numbered:
            offsets.append((cursor, number))
            body_parts.append(line)
            cursor += len(line) + 1
        body = "\n".join(body_parts)
        for name, rx in TELL_PATTERNS:
            if name in ("sales-language", "slop-vocab"):
                continue
            for m in rx.finditer(body):
                line = body.count("\n", 0, m.start()) + 1
                findings.append((line, name, m.group(0)[:60]))
    return findings


def scan():
    results = {}
    for name in repository_files():
        if not in_scope(name):
            continue
        path = ROOT / name
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        findings = scan_text(text, path.suffix.lower())
        if findings:
            results[name] = findings
    return results


def self_test():
    failures = []
    for name, suffix, text in [(n, s, t) for n, s, t in SELF_TEST_CASES]:
        findings = scan_text(text, suffix)
        rules = {rule for _, rule, _ in findings}
        if name == "clean-prose" or name.startswith(("identifier", "fenced", "inline")):
            if findings:
                failures.append(f"{name}: expected no findings, got {sorted(rules)}")
        elif name not in rules:
            failures.append(f"{name}: expected {name} finding, got {sorted(rules) or 'none'}")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} self-test case(s) failed")
        return 1
    print(f"PASS  {len(SELF_TEST_CASES)} self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    paths = [a for a in argv if not a.startswith("-")]
    if paths:
        all_findings = []
        for p in [Path(a) for a in paths]:
            if p.is_file():
                all_findings.extend(lint_text(p.read_text(errors="replace"), str(p)))
        for path, line, rule, snippet in all_findings:
            loc = f"{path}:{line}" if line else path
            print(f"{loc}: {rule}: {snippet}")
        print(f"prose_lint: {len(all_findings)} finding(s) in {len(paths)} file(s)")
        return 1 if all_findings else 0
    results = scan()
    total = 0
    for name in sorted(results):
        for line, rule, snippet in results[name]:
            print(f"FAIL  {name}:{line}: {rule}: {snippet}")
            total += 1
    if total:
        print(f"FAIL  {total} banned-vocabulary finding(s) in {len(results)} file(s)")
        return 1
    print("PASS  no banned vocabulary in tracked prose surfaces")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
