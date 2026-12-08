import json
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
BASELINE = SCRIPT.with_name("ts_deadcode_baseline.json")
KNIP_VERSION = "6.53.0"
TARGETS = (Path("frontend"), Path("backend/analyst"))
ISSUE_KINDS = ("files", "exports", "types", "nsExports", "nsTypes", "enumMembers", "namespaceMembers", "duplicates")
KIND_LABELS = {
    "files": "file",
    "exports": "export",
    "types": "exported type",
    "nsExports": "namespace export",
    "nsTypes": "namespace exported type",
    "enumMembers": "enum member",
    "namespaceMembers": "namespace member",
    "duplicates": "duplicate export",
}


def knip_command():
    return [
        "npx",
        "--yes",
        f"knip@{KNIP_VERSION}",
        "--files",
        "--exports",
        "--reporter",
        "json",
        "--no-exit-code",
        "--no-progress",
        "--no-config-hints",
    ]


def item_name(item):
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        for key in ("name", "symbol", "identifier"):
            value = item.get(key)
            if isinstance(value, str) and value:
                return value
    return ""


def item_line(item):
    if isinstance(item, dict) and isinstance(item.get("line"), int):
        return item["line"]
    return 0


def flatten_issues(target, payload):
    findings = {}
    rows = payload.get("issues")
    if not isinstance(rows, list):
        raise ValueError(f"{target}: knip JSON did not contain an issues array")
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("file"), str):
            continue
        for kind in ISSUE_KINDS:
            items = row.get(kind)
            if not isinstance(items, list):
                continue
            for item in items:
                name = item_name(item)
                if not name:
                    continue
                key = f"{target.as_posix()}/{row['file']}|{kind}|{name}"
                findings[key] = {
                    "target": target.as_posix(),
                    "file": row["file"],
                    "kind": kind,
                    "name": name,
                    "line": item_line(item),
                }
    return findings


def run_knip(target):
    command = knip_command()
    result = subprocess.run(
        command,
        cwd=ROOT / target,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip() or f"exit {result.returncode}"
        raise RuntimeError(f"{target}: knip failed: {detail}")
    try:
        return flatten_issues(target, json.loads(result.stdout))
    except json.JSONDecodeError as error:
        raise RuntimeError(f"{target}: knip did not emit JSON: {error}") from error


def scan():
    findings = {}
    for target in TARGETS:
        findings.update(run_knip(target))
    return findings


def load_baseline():
    if not BASELINE.exists():
        return {}
    return {str(key): int(value) for key, value in json.loads(BASELINE.read_text(encoding="utf-8")).items()}


def write_baseline():
    counts = {}
    for key in scan():
        counts[key] = counts.get(key, 0) + 1
    BASELINE.write_text(json.dumps(counts, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"baseline written: {sum(counts.values())} recorded TypeScript dead-code issue(s)")


def fresh_findings(findings, baseline):
    remaining = dict(baseline)
    fresh = []
    for key in sorted(findings):
        if remaining.get(key, 0):
            remaining[key] -= 1
        else:
            fresh.append(key)
    return fresh


def self_test():
    payload = {
        "issues": [
            {
                "file": "components/example.tsx",
                "files": [{"name": "components/orphan.tsx"}],
                "exports": [{"name": "DeadWidget", "line": 7, "col": 17}],
                "types": [{"name": "DeadWidgetProps", "line": 3, "col": 18}],
                "duplicates": [],
                "enumMembers": [],
                "namespaceMembers": [],
            }
        ]
    }
    findings = flatten_issues(Path("frontend"), payload)
    file_key = "frontend/components/example.tsx|files|components/orphan.tsx"
    export_key = "frontend/components/example.tsx|exports|DeadWidget"
    type_key = "frontend/components/example.tsx|types|DeadWidgetProps"
    failures = []
    if file_key not in findings or export_key not in findings or type_key not in findings:
        failures.append("fixture findings were not normalized")
    if fresh_findings(findings, {}) != sorted([file_key, export_key, type_key]):
        failures.append("empty baseline did not report all fixture findings")
    if fresh_findings(findings, {file_key: 1, export_key: 1, type_key: 1}):
        failures.append("recorded baseline entries were reported as fresh")
    if not fresh_findings(findings, {file_key: 1, export_key: 1}):
        failures.append("a new exported type was not detected")
    command = knip_command()
    if f"knip@{KNIP_VERSION}" not in command or "--files" not in command or "--exports" not in command or "json" not in command:
        failures.append("knip invocation is not pinned to the dead-code JSON scan")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        return 1
    print("PASS  5 TypeScript dead-code scanner self-test case(s)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    if "--write-baseline" in argv:
        write_baseline()
        return 0
    try:
        findings = scan()
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        print(f"FAIL  {error}")
        return 2
    baseline = load_baseline()
    fresh = fresh_findings(findings, baseline)
    for key in fresh:
        detail = findings[key]
        location = f"{detail['target']}/{detail['file']}"
        if detail["line"]:
            location = f"{location}:{detail['line']}"
        label = KIND_LABELS.get(detail["kind"], detail["kind"])
        print(f"FAIL  {location}: unused TypeScript {label} {detail['name']}; remove it or wire it into product use")
    if fresh:
        print(f"FAIL  {len(fresh)} new TypeScript/React dead-code issue(s)")
        return 1
    print(f"PASS  no new TypeScript/React dead-code issues ({len(findings)} current issue(s) within the ratchet baseline)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
