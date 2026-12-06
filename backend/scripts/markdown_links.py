import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
EXCLUDED_DIRS = {".git", "node_modules", ".venv", ".next", "dist", "build", "__pycache__"}
LINK = re.compile(r"\[[^]]+\]\(([^)\s]+)(?:\s+[^)]*)?\)")
SKIP_SCHEMES = ("http://", "https://", "mailto:")


def markdown_files():
    result = subprocess.run(["git", "ls-files", "*.md"], cwd=ROOT, capture_output=True, text=True, check=True)
    return [name for name in result.stdout.splitlines() if not any(part in EXCLUDED_DIRS for part in Path(name).parts)]


def slugify(text):
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[`*_~]", "", text).strip().lower()
    text = re.sub(r"[^\w\-\s]", "", text, flags=re.UNICODE)
    return re.sub(r"\s+", "-", text)


def headings(path):
    counts = {}
    found = set()
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = re.match(r"^#{1,6}\s+(.+?)\s*#*\s*$", line)
        if not match:
            continue
        slug = slugify(match.group(1))
        count = counts.get(slug, 0)
        counts[slug] = count + 1
        found.add(slug if count == 0 else f"{slug}-{count}")
    return found


def scan():
    findings = []
    for name in markdown_files():
        path = ROOT / name
        if not path.exists():
            continue
        for line_no, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            for match in LINK.finditer(line):
                href = match.group(1)
                if href.startswith(SKIP_SCHEMES) or href.startswith("{{"):
                    continue
                target, separator, fragment = href.partition("#")
                resolved = (path.parent / target).resolve() if target else path.resolve()
                try:
                    resolved.relative_to(ROOT)
                except ValueError:
                    findings.append((name, line_no, href, "link escapes the repository"))
                    continue
                if not resolved.exists():
                    findings.append((name, line_no, href, "target does not exist"))
                    continue
                if separator and resolved.suffix == ".md":
                    anchor = unquote(fragment).lower()
                    if anchor and anchor not in headings(resolved):
                        findings.append((name, line_no, href, "heading fragment does not exist"))
    return findings


def main(argv):
    findings = scan()
    for name, line_no, href, reason in findings:
        print(f"FAIL {name}:{line_no}: broken markdown link {href}: {reason}")
    if findings:
        print(f"FAIL {len(findings)} broken markdown link(s); update or remove the reference")
        return 1
    print("PASS all local markdown links resolve")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
