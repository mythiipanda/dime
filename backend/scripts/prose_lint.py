import re
import sys
from pathlib import Path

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

def main():
    paths = [Path(a) for a in sys.argv[1:]]
    all_findings = []
    for p in paths:
        if p.is_file():
            all_findings.extend(lint_text(p.read_text(errors="replace"), str(p)))
    for path, line, rule, snippet in all_findings:
        loc = f"{path}:{line}" if line else path
        print(f"{loc}: {rule}: {snippet}")
    print(f"prose_lint: {len(all_findings)} finding(s) in {len(paths)} file(s)")
    return 1 if all_findings else 0

if __name__ == "__main__":
    sys.exit(main())
