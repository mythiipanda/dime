import json
import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
BASELINE = SCRIPT.with_name("design_lint_baseline.json")
EXCLUDED_DIRS = {"node_modules", ".next", "dist", "out", "coverage"}
SOURCE_SUFFIXES = {".ts", ".tsx", ".css"}
FOUNDATION_FILES = {
    "frontend/app/globals.css",
    "frontend/app/system.css",
    "frontend/lib/team-colors.ts",
    "frontend/lib/export-document.ts",
}
RULE_FIXES = {
    "arbitrary-text-size": "use the four type roles in DESIGN.md instead of a one-off text-[Npx] size",
    "arbitrary-radius": "use the radius tokens in system.css instead of a one-off rounded-[Npx] radius",
    "raw-hex-color": "use semantic color tokens from globals.css instead of a raw hex color",
    "purple-family-color": "use semantic tokens or a real data palette; purple, violet, indigo and fuchsia are not product colors",
    "forbidden-font": "use Plus Jakarta Sans, Inter, or JetBrains Mono through the font tokens",
    "sparkles-icon": "use the Phosphor icon set",
    "base-ui": "use shadcn/ui's Radix variant or components/ds, not Base UI",
    "bespoke-shadow": "use shadow-overlay for floating panels or no shadow; do not add one-off elevation",
}
RULES = (
    ("arbitrary-text-size", re.compile(r"text-\[[0-9.]+px\]|font-size\s*:\s*[0-9.]+px")),
    ("arbitrary-radius", re.compile(r"rounded-\[(?!var\(|inherit\b)[^]]+\]|border-radius\s*:\s*[0-9.]+px")),
    ("raw-hex-color", re.compile(r"#[0-9a-fA-F]{3,8}\b")),
    ("purple-family-color", re.compile(r"\b(?:purple|violet|indigo|fuchsia)(?:-\d{2,3})?\b", re.I)),
    ("forbidden-font", re.compile(r"\b(?:Geist|Instrument Serif)\b")),
    ("sparkles-icon", re.compile(r"\bSparkles\b")),
    ("base-ui", re.compile(r"@base-ui-components|\bBase UI\b")),
    ("bespoke-shadow", re.compile(r"shadow-\[(?!var\()[^]]+\]|box-shadow\s*:(?!\s*(?:var\(|none\b))\s*[^;]+")),
)
SELF_TEST_CASES = (
    ("arbitrary-text-size", '<p className="text-[13px]">x</p>'),
    ("arbitrary-text-size", 'font-size: 13px;'),
    ("arbitrary-radius", '<div className="rounded-[7px]">x</div>'),
    ("arbitrary-radius", 'border-radius: 7px;'),
    ("raw-hex-color", 'const color = "#112233"'),
    ("purple-family-color", '<div className="bg-violet-500">x</div>'),
    ("forbidden-font", 'const family = "Geist"'),
    ("sparkles-icon", 'import { Sparkles } from "lucide-react"'),
    ("base-ui", 'import { Select } from "@base-ui-components/react"'),
    ("bespoke-shadow", '<div className="shadow-[0_1px_2px_black]">x</div>'),
    ("bespoke-shadow", 'box-shadow: 0 1px 2px black;'),
)


def repository_files():
    result = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True)
    names = []
    for name in result.stdout.splitlines():
        path = Path(name)
        if not name.startswith("frontend/") or path.suffix not in SOURCE_SUFFIXES:
            continue
        if any(part in EXCLUDED_DIRS for part in path.parts):
            continue
        names.append(name)
    return names


def issue_reference(line, match):
    digits = match.group(0)[1:]
    return digits.isdigit() and match.start() > 0 and match.end() < len(line) and line[match.start() - 1] == "(" and line[match.end()] == ")"


def scan_file(name):
    text = (ROOT / name).read_text(encoding="utf-8", errors="replace")
    findings = []
    for line_no, line in enumerate(text.splitlines(), 1):
        for rule, pattern in RULES:
            if rule == "raw-hex-color" and name in FOUNDATION_FILES:
                continue
            for match in pattern.finditer(line):
                if rule == "raw-hex-color" and issue_reference(line, match):
                    continue
                findings.append({
                    "file": name,
                    "line": line_no,
                    "rule": rule,
                    "snippet": match.group(0),
                })
    return findings


def scan():
    return [finding for name in repository_files() for finding in scan_file(name)]


def key(finding):
    return f"{finding['file']}|{finding['rule']}|{finding['snippet']}"


def load_baseline():
    if not BASELINE.exists():
        return {}
    return {str(k): int(v) for k, v in json.loads(BASELINE.read_text(encoding="utf-8")).items()}


def write_baseline():
    counts = {}
    for finding in scan():
        counts[key(finding)] = counts.get(key(finding), 0) + 1
    BASELINE.write_text(json.dumps(counts, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"baseline written: {sum(counts.values())} recorded violation(s)")


def self_test():
    failures = []
    for rule, text in SELF_TEST_CASES:
        matches = [name for name, pattern in RULES if pattern.search(text)]
        if rule not in matches:
            failures.append(rule)
    shadow = dict(RULES)["bespoke-shadow"]
    for token in ("box-shadow: var(--shadow-btn);", "box-shadow:   none;"):
        if shadow.search(token):
            failures.append(token)
    if failures:
        print("FAIL design_lint self-test missed: " + ", ".join(failures))
        return 1
    print(f"PASS {len(SELF_TEST_CASES)} design_lint self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    if "--write-baseline" in argv:
        write_baseline()
        return 0
    baseline = load_baseline()
    current = scan()
    remaining = dict(baseline)
    fresh = []
    for finding in current:
        marker = key(finding)
        if remaining.get(marker, 0):
            remaining[marker] -= 1
        else:
            fresh.append(finding)
    for finding in fresh:
        fix = RULE_FIXES[finding["rule"]]
        print(f"FAIL {finding['file']}:{finding['line']}: {finding['rule']} ({finding['snippet']}): {fix}")
    if fresh:
        print(f"FAIL {len(fresh)} new design-system violation(s)")
        return 1
    print(f"PASS no new design-system violations ({len(current)} recorded violation(s) unchanged)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
