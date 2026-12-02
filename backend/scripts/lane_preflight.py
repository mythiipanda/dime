import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PASS = "PASS"
FAIL = "FAIL"
SKIP = "SKIP"
WARN = "WARN"
MAX_DETAIL_CHARS = 3500
GOLDEN_PATH = "backend/tests/tool_schema_golden.json"
PINS_PATH = "backend/tests/skill_content_pins.json"
TOOL_SCHEMA_PREFIXES = (
    "backend/shared/tools/",
    "backend/analyst/tools/",
)
TOOL_SCHEMA_FILES = {
    "backend/analyst/direct_data.py",
    "backend/analyst/gen-manifest.mjs",
    "backend/analyst/python-tools.ts",
    "backend/analyst/python_tools.py",
    "backend/scripts/write_tool_schema_golden.py",
    "backend/tests/test_tool_schema_golden.py",
    "backend/tests/test_tool_schema_payload_budget.py",
    GOLDEN_PATH,
}
LOCKFILE_PATHS = {
    "frontend/package.json",
    "frontend/bun.lock",
    "frontend/package-lock.json",
}
SKILL_PIN_FILES = {
    "backend/scripts/write_skill_content_pins.py",
    "backend/tests/test_skill_content_pins.py",
    PINS_PATH,
}
CRITICAL_PATHS = {
    "backend/shared/possessions.py",
    "backend/shared/sources/cap_history.py",
    "backend/shared/sources/cba_article_vii.py",
    "backend/shared/tools/cap_holds.py",
    "backend/shared/tools/cap_rules.py",
    "backend/shared/tools/cap_sheet.py",
    "backend/shared/tools/possessions.py",
    "backend/shared/tools/signing_contract_rules.py",
    "backend/shared/tools/signing_rules.py",
    "backend/shared/tools/wpa.py",
    "backend/shared/tools/wpamodel.py",
    "backend/shared/tools/league/cap_hold_derivation.py",
    "backend/shared/tools/league/cap_lines.py",
    "backend/shared/tools/league/cap_projection.py",
    "backend/shared/tools/league/cap_projection_moves.py",
    "backend/shared/tools/league/cap_projection_output.py",
    "backend/shared/tools/league/cap_projection_rules.py",
    "backend/shared/tools/league/cap_projection_state.py",
    "backend/shared/tools/league/cap_scenario.py",
    "backend/shared/tools/league/cap_sheet.py",
    "backend/shared/tools/league/cba_cap.py",
    "backend/shared/tools/league/cba_two_way.py",
    "backend/shared/tools/league/clutch.py",
    "backend/shared/tools/league/league_cap_explorer.py",
    "backend/shared/tools/league/trade_legality.py",
    "backend/shared/tools/league/trade_value.py",
    "backend/shared/tools/player/clutch_splits.py",
}
BUN_SPEC = "bun@1.4.5"
BUN_DOWNLOAD_TIMEOUT = 300
VALIDATION_TIMEOUT = 120


def clip(text, limit=MAX_DETAIL_CHARS):
    value = (text or "").strip()
    if len(value) <= limit:
        return value
    return "...\n" + value[-limit:]


def command_text(command):
    return subprocess.list2cmdline([str(part) for part in command])


def run_process(command, cwd=ROOT, timeout=120):
    started = time.perf_counter()
    try:
        completed = subprocess.run(
            command,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
        return {
            "command": command,
            "returncode": completed.returncode,
            "stdout": completed.stdout,
            "stderr": completed.stderr,
            "duration_ms": round((time.perf_counter() - started) * 1000),
        }
    except FileNotFoundError as error:
        return {
            "command": command,
            "returncode": 127,
            "stdout": "",
            "stderr": str(error),
            "duration_ms": round((time.perf_counter() - started) * 1000),
        }
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout if isinstance(error.stdout, str) else ""
        stderr = error.stderr if isinstance(error.stderr, str) else ""
        return {
            "command": command,
            "returncode": 124,
            "stdout": stdout,
            "stderr": f"{stderr}\ntimed out after {timeout}s".strip(),
            "duration_ms": round((time.perf_counter() - started) * 1000),
        }


def git_run(args, timeout=30):
    return run_process(["git", *args], ROOT, timeout)


def process_details(result):
    sections = [f"$ {command_text(result['command'])}", f"exit {result['returncode']}"]
    if result["stdout"].strip():
        sections.append("stdout:\n" + clip(result["stdout"]))
    if result["stderr"].strip():
        sections.append("stderr:\n" + clip(result["stderr"]))
    return clip("\n".join(sections))


def check_result(name, status, summary, started, remediation=None, details=None, extra=None):
    item = {
        "name": name,
        "status": status,
        "summary": summary,
        "duration_ms": round((time.perf_counter() - started) * 1000),
    }
    if remediation:
        item["remediation"] = remediation
    if details:
        item["details"] = details
    if extra:
        item.update(extra)
    return item


def skip_result(name, reason):
    return {
        "name": name,
        "status": SKIP,
        "summary": reason,
        "duration_ms": 0,
    }


def zsplit(output):
    return [part for part in output.split("\0") if part]


def normalize_path(path):
    normalized = path.replace("\\", "/")
    return normalized[2:] if normalized.startswith("./") else normalized


def changed_paths(merge_base):
    diff = git_run(["diff", "--name-only", "-z", merge_base, "--"])
    if diff["returncode"] != 0:
        raise RuntimeError(process_details(diff))
    untracked = git_run(["ls-files", "--others", "--exclude-standard", "-z"])
    if untracked["returncode"] != 0:
        raise RuntimeError(process_details(untracked))
    paths = set(zsplit(diff["stdout"]))
    paths.update(zsplit(untracked["stdout"]))
    return sorted(normalize_path(path) for path in paths)


def schema_relevant(path):
    if any(path.startswith(prefix) for prefix in TOOL_SCHEMA_PREFIXES):
        return True
    return path in TOOL_SCHEMA_FILES


def skill_relevant(path):
    if path in SKILL_PIN_FILES:
        return True
    parts = path.split("/")
    return (
        len(parts) == 5
        and parts[:3] == ["backend", "analyst", "skills"]
        and bool(parts[3])
        and parts[4] == "SKILL.md"
    )


def lockfile_relevant(path):
    return path in LOCKFILE_PATHS


def critical_relevant(path):
    return path in CRITICAL_PATHS


def diff_triggers(paths):
    return {
        "schema": any(schema_relevant(path) for path in paths),
        "skill": any(skill_relevant(path) for path in paths),
        "lockfiles": any(lockfile_relevant(path) for path in paths),
        "critical": [path for path in paths if critical_relevant(path)],
    }


def executable(names):
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return names[-1]


def npm_executable():
    return executable(["npm.cmd", "npm"] if os.name == "nt" else ["npm"])


def npx_executable():
    return executable(["npx.cmd", "npx"] if os.name == "nt" else ["npx"])


def read_bytes_or_none(path):
    return path.read_bytes() if path.exists() else None


def restore_file_bytes(path, data):
    if data is None:
        if path.exists():
            path.unlink()
        return
    path.write_bytes(data)


def artifact_status(path):
    status = git_run(["status", "--porcelain", "--", path])
    if status["returncode"] != 0:
        return "git-status-unavailable"
    return status["stdout"].strip()


def regeneration_remediation(artifact):
    return (
        f"preflight restored `{artifact}` after probing; run the canonical regenerator yourself, "
        f"inspect the diff, then `git add {artifact}` and commit it with the source change. "
        "If the drift was unintended, fix the schema or skill source instead"
    )


def probe_regeneration(artifact_path, command):
    before = read_bytes_or_none(artifact_path)
    try:
        regenerated = run_process(command, ROOT, VALIDATION_TIMEOUT)
        after = read_bytes_or_none(artifact_path)
    finally:
        try:
            restore_file_bytes(artifact_path, before)
            restore_error = None
        except OSError as error:
            restore_error = str(error)
    return regenerated, before, after, restore_error


def regeneration_check(name, artifact, script, flag, applicable, skip_reason):
    if not applicable:
        return skip_result(name, skip_reason)
    started = time.perf_counter()
    artifact_path = ROOT / artifact
    command = [sys.executable, script, flag]
    status = artifact_status(artifact)
    regenerated, before, after, restore_error = probe_regeneration(artifact_path, command)
    if restore_error:
        details = process_details(regenerated) + f"\nrestore failed: {restore_error}"
        return check_result(name, FAIL, "regeneration probe could not restore the original artifact bytes",
                            started, "inspect the artifact manually and restore the intended bytes before retrying",
                            details)
    if regenerated["returncode"] != 0:
        remediation = (
            f"run `{command_text(command)}` from the repository root after installing "
            "backend/requirements.txt in the active Python environment"
        )
        return check_result(name, FAIL, "canonical regeneration did not complete", started,
                            remediation, process_details(regenerated))
    changed = before != after
    if changed or status:
        if changed and status:
            state = "live regeneration differs from the uncommitted artifact"
        elif changed:
            state = "live regeneration differs from the committed artifact"
        else:
            state = "artifact changes are not committed"
        details = f"{state}\ngit status: {status or '<clean>'}\noriginal artifact bytes restored after the probe"
        return check_result(name, FAIL, "committed artifact is stale or the regenerated artifact is uncommitted",
                            started, regeneration_remediation(artifact), details,
                            {"regeneration_changed": changed})
    return check_result(name, PASS, "live regeneration is byte-identical to the committed artifact",
                        started, extra={"regeneration_changed": changed})


def payload_budget_check(applicable):
    name = "tool-schema-payload-budget"
    if not applicable:
        return skip_result(name, "no tool schema or description inputs in the diff")
    started = time.perf_counter()
    command = [sys.executable, "-m", "pytest", "backend/tests/test_tool_schema_payload_budget.py", "-x", "-q"]
    completed = run_process(command, ROOT, VALIDATION_TIMEOUT)
    if completed["returncode"] == 0:
        return check_result(name, PASS, "schema and description payload remains within budget", started)
    remediation = (
        "trim tool descriptions or schema parameter text until "
        "`python -m pytest backend/tests/test_tool_schema_payload_budget.py -x -q` passes; "
        "do not raise the budget without explicit approval"
    )
    return check_result(name, FAIL, "schema payload budget failed", started,
                        remediation, process_details(completed))


def schema_contract_check(applicable):
    name = "tool-schema-contract"
    if not applicable:
        return skip_result(name, "no tool schema or description inputs in the diff")
    started = time.perf_counter()
    command = [sys.executable, "-m", "pytest", "backend/tests/test_tool_schema_golden.py", "-x", "-q"]
    completed = run_process(command, ROOT, VALIDATION_TIMEOUT)
    if completed["returncode"] == 0:
        return check_result(name, PASS, "schema golden tests pass, including the manifest description ban", started)
    remediation = (
        "fix the schema contract reported by "
        "`python -m pytest backend/tests/test_tool_schema_golden.py -x -q`; in particular, "
        "strip description keys from backend/analyst/tools/manifest.json because decorator text is authoritative"
    )
    return check_result(name, FAIL, "tool schema golden contract failed", started,
                        remediation, process_details(completed))


def restore_validated_file(path, before):
    after = read_bytes_or_none(path)
    restore_error = None
    if after != before:
        try:
            restore_file_bytes(path, before)
        except OSError as error:
            restore_error = str(error)
    return after, restore_error


def lockfile_mutation_details(completed, before, after, lockfile, restore_error=None):
    details = process_details(completed)
    if before != after:
        details += f"\n{lockfile} changed during a non-mutating validation run; restoration was attempted"
    if restore_error:
        details += f"\n{lockfile} restore failed: {restore_error}"
    return details


def bun_lockfile_check(applicable):
    name = "frontend-bun-lockfile"
    if not applicable:
        return skip_result(name, "no frontend dependency manifest or lockfile in the diff")
    started = time.perf_counter()
    lock_path = ROOT / "frontend" / "bun.lock"
    if not lock_path.exists():
        remediation = f"run `cd frontend && npx {BUN_SPEC} install`, then commit `frontend/bun.lock`"
        return check_result(name, FAIL, "frontend/bun.lock is missing", started, remediation)
    before = read_bytes_or_none(lock_path)
    provision_command = [npx_executable(), "--yes", BUN_SPEC, "--version"]
    provisioned = run_process(provision_command, ROOT / "frontend", BUN_DOWNLOAD_TIMEOUT)
    if provisioned["returncode"] != 0:
        remediation = (
            "check network access to the npm registry or preinstall the pinned Bun package; "
            "the download probe has a separate 300s cold-cache budget"
        )
        return check_result(name, FAIL, "could not provision the pinned Bun validator", started,
                            remediation, process_details(provisioned))
    command = [
        npx_executable(), "--yes", BUN_SPEC, "install", "--frozen-lockfile",
        "--dry-run", "--ignore-scripts",
    ]
    completed = run_process(command, ROOT / "frontend", VALIDATION_TIMEOUT)
    after, restore_error = restore_validated_file(lock_path, before)
    if completed["returncode"] == 0 and before == after:
        return check_result(name, PASS, "Bun 1.4.5 frozen-lockfile dry run accepts frontend/bun.lock", started)
    remediation = (
        f"run `cd frontend && npx {BUN_SPEC} install` to regenerate the Bun lockfile, then commit "
        "`frontend/bun.lock` with `frontend/package.json`"
    )
    details = lockfile_mutation_details(completed, before, after, "frontend/bun.lock", restore_error)
    return check_result(name, FAIL, "Bun frozen-lockfile validation failed", started,
                        remediation, details)


def package_lock_check(applicable):
    name = "frontend-package-lock"
    if not applicable:
        return skip_result(name, "no frontend dependency manifest or lockfile in the diff")
    started = time.perf_counter()
    lock_path = ROOT / "frontend" / "package-lock.json"
    if not lock_path.exists():
        remediation = (
            "run `cd frontend && npm install --package-lock-only --ignore-scripts`, then commit "
            "`frontend/package-lock.json`"
        )
        return check_result(name, FAIL, "frontend/package-lock.json is missing", started, remediation)
    before = read_bytes_or_none(lock_path)
    command = [
        npm_executable(), "ci", "--dry-run", "--ignore-scripts", "--no-audit",
        "--no-fund", "--loglevel=error",
    ]
    completed = run_process(command, ROOT / "frontend", VALIDATION_TIMEOUT)
    after, restore_error = restore_validated_file(lock_path, before)
    if completed["returncode"] == 0 and before == after:
        return check_result(name, PASS, "npm ci dry run accepts frontend/package-lock.json", started)
    remediation = (
        "run `cd frontend && npm install --package-lock-only --ignore-scripts` to regenerate the npm "
        "lockfile, then commit `frontend/package-lock.json` with `frontend/package.json`"
    )
    details = lockfile_mutation_details(completed, before, after, "frontend/package-lock.json", restore_error)
    return check_result(name, FAIL, "npm package-lock consistency validation failed", started,
                        remediation, details)


def strip_jsonc_trailing_commas(text):
    output = []
    index = 0
    in_string = False
    escaped = False
    while index < len(text):
        char = text[index]
        if in_string:
            output.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            index += 1
            continue
        if char == '"':
            in_string = True
            output.append(char)
            index += 1
            continue
        if char == ",":
            lookahead = index + 1
            while lookahead < len(text) and text[lookahead].isspace():
                lookahead += 1
            if lookahead < len(text) and text[lookahead] in "}]":
                index += 1
                continue
        output.append(char)
        index += 1
    return "".join(output)


def read_json_file(path, jsonc=False):
    text = path.read_text(encoding="utf-8")
    if jsonc:
        text = strip_jsonc_trailing_commas(text)
    return json.loads(text)


def root_dependency_names():
    package = read_json_file(ROOT / "frontend" / "package.json")
    names = set((package.get("dependencies") or {}).keys())
    names.update((package.get("devDependencies") or {}).keys())
    return sorted(names)


def bun_version(entry):
    if not isinstance(entry, list) or not entry or not isinstance(entry[0], str):
        return None
    return entry[0].rsplit("@", 1)[-1]


def lock_alignment_mismatches():
    bun = read_json_file(ROOT / "frontend" / "bun.lock", jsonc=True)
    npm = read_json_file(ROOT / "frontend" / "package-lock.json")
    bun_packages = bun.get("packages") or {}
    npm_packages = npm.get("packages") or {}
    mismatches = []
    for name in root_dependency_names():
        bun_selected = bun_version(bun_packages.get(name))
        npm_entry = npm_packages.get(f"node_modules/{name}") or {}
        npm_selected = npm_entry.get("version")
        if bun_selected != npm_selected:
            mismatches.append(f"{name}: bun={bun_selected or '<missing>'} npm={npm_selected or '<missing>'}")
    return mismatches


def lock_alignment_check(applicable):
    name = "frontend-lockfile-alignment"
    if not applicable:
        return skip_result(name, "no frontend dependency manifest or lockfile in the diff")
    started = time.perf_counter()
    try:
        mismatches = lock_alignment_mismatches()
    except (OSError, json.JSONDecodeError, TypeError, AttributeError) as error:
        remediation = (
            "regenerate both lockfiles from the same frontend/package.json with "
            f"`cd frontend && npx {BUN_SPEC} install && npm install --package-lock-only --ignore-scripts`, "
            "then commit `frontend/bun.lock` and `frontend/package-lock.json`"
        )
        return check_result(name, FAIL, "could not parse both frontend lockfiles", started,
                            remediation, str(error))
    if not mismatches:
        return check_result(name, PASS, "root dependency versions agree across Bun and npm lockfiles", started)
    remediation = (
        "regenerate both lockfiles from the same frontend/package.json with "
        f"`cd frontend && npx {BUN_SPEC} install && npm install --package-lock-only --ignore-scripts`, "
        "then commit both lockfiles together"
    )
    details = "root dependency split-brain:\n" + "\n".join(mismatches[:30])
    return check_result(name, FAIL, "frontend lockfiles select different root dependency versions", started,
                        remediation, details)


def critical_suite_check(paths, full):
    name = "shared-critical-suite"
    critical = diff_triggers(paths)["critical"]
    if not critical:
        return skip_result(name, "no explicitly owned critical shared modules in the diff")
    started = time.perf_counter()
    command = [sys.executable, "-m", "pytest", "backend/tests", "-q", "-m", "not canonical_warehouse"]
    if full:
        completed = run_process(command, ROOT, 1800)
        if completed["returncode"] == 0:
            return check_result(name, PASS, "full noncanonical backend suite passed for shared critical modules",
                                started, extra={"critical_paths": critical})
        remediation = (
            "fix the backend failures or compare them against the same base and environment before "
            "opening the PR; the required command is `python -m pytest backend/tests -q -m "
            "\"not canonical_warehouse\"`"
        )
        return check_result(name, FAIL, "full noncanonical backend suite failed", started,
                            remediation, process_details(completed), {"critical_paths": critical})
    summary = (
        "diff touches explicitly owned critical shared modules; the full noncanonical backend "
        "suite is required before merge"
    )
    remediation = (
        "rerun `python backend/scripts/lane_preflight.py --full` to execute "
        "`python -m pytest backend/tests -q -m \"not canonical_warehouse\"`, or pass "
        "`--acknowledge-warn` after consciously accepting the remaining risk"
    )
    details = "touched critical paths:\n" + "\n".join(critical)
    return check_result(name, WARN, summary, started, remediation, details, {"critical_paths": critical})


def no_comments_check():
    name = "no-comments"
    started = time.perf_counter()
    command = [sys.executable, "backend/scripts/no_comments.py"]
    completed = run_process(command, ROOT, 120)
    if completed["returncode"] == 0:
        return check_result(name, PASS, "zero-comment policy passes", started)
    remediation = (
        "remove the newly introduced comments or docstrings reported by "
        "`python backend/scripts/no_comments.py`; only recognized machine directives are allowed"
    )
    return check_result(name, FAIL, "zero-comment policy failed", started,
                        remediation, process_details(completed))


def resolve_merge_base(base):
    verify = git_run(["rev-parse", "--verify", base])
    if verify["returncode"] != 0:
        details = process_details(verify)
        raise ValueError(f"base ref `{base}` is unavailable; run `git fetch origin dev`\n{details}")
    merge_base = git_run(["merge-base", "HEAD", base])
    if merge_base["returncode"] != 0 or not merge_base["stdout"].strip():
        details = process_details(merge_base)
        raise ValueError(f"no merge-base between HEAD and `{base}`\n{details}")
    return merge_base["stdout"].strip().splitlines()[0]


def build_checks(paths, full):
    triggers = diff_triggers(paths)
    schema = triggers["schema"]
    skill = triggers["skill"]
    lockfiles = triggers["lockfiles"]
    return [
        regeneration_check(
            "tool-schema-golden",
            GOLDEN_PATH,
            "backend/scripts/write_tool_schema_golden.py",
            "--write-golden",
            schema,
            "no tool schema or description inputs in the diff",
        ),
        regeneration_check(
            "skill-content-pins",
            PINS_PATH,
            "backend/scripts/write_skill_content_pins.py",
            "--write-pins",
            skill,
            "no pinned skill inputs in the diff",
        ),
        payload_budget_check(schema),
        schema_contract_check(schema),
        bun_lockfile_check(lockfiles),
        package_lock_check(lockfiles),
        lock_alignment_check(lockfiles),
        critical_suite_check(paths, full),
        no_comments_check(),
    ]


def outcome(checks, acknowledge_warn):
    failures = [check for check in checks if check["status"] == FAIL]
    warnings = [check for check in checks if check["status"] == WARN]
    return {
        "failed": bool(failures),
        "warnings": len(warnings),
        "unacknowledged_warnings": bool(warnings) and not acknowledge_warn,
        "exit_code": 1 if failures or (warnings and not acknowledge_warn) else 0,
    }


def print_check(check):
    duration = check["duration_ms"] / 1000
    print(f"{check['status']:<4}  {check['name']} - {check['summary']} ({duration:.1f}s)")
    if check.get("details") and check["status"] in {FAIL, WARN}:
        for line in check["details"].splitlines():
            print(f"      {line}")
    if check.get("remediation") and check["status"] in {FAIL, WARN}:
        print(f"      remediation: {check['remediation']}")


def print_human(report):
    merge_base = report["merge_base"][:12] if report["merge_base"] else "none"
    print(
        f"lane-preflight base={report['base']} merge_base={merge_base} "
        f"changed_files={len(report['changed_files'])}"
    )
    for check in report["checks"]:
        print_check(check)
    if report["exit_code"] == 0 and report["warnings"]:
        print("RESULT PASS - warn acknowledged")
    elif report["exit_code"] == 0:
        print("RESULT PASS")
    elif report["unacknowledged_warnings"] and not report["failed"]:
        print("RESULT FAIL - unacknowledged WARN; rerun with --full or --acknowledge-warn")
    else:
        print("RESULT FAIL")


def parse_args(argv):
    epilog = """Examples:
  python backend/scripts/lane_preflight.py
  python backend/scripts/lane_preflight.py --json
  python backend/scripts/lane_preflight.py --full
  python backend/scripts/lane_preflight.py --acknowledge-warn
  python backend/scripts/lane_preflight.py --base origin/dev

Scope note: blackboard claims, branch ownership scans, review state, and merge
authorization are external lane-coordination state. This mechanical gate does
not infer or enforce them.
"""
    parser = argparse.ArgumentParser(
        prog="lane_preflight.py",
        description=(
            "Run the diff-scoped mechanical lane preflight against origin/dev. "
            "PASS and SKIP are explanatory; FAIL prints exact remediation. WARN requires "
            "--full or --acknowledge-warn before the command exits zero."
        ),
        epilog=epilog,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--base", default="origin/dev", help="base ref for the merge-base diff")
    parser.add_argument("--full", action="store_true", help="run the full noncanonical backend suite when critical shared modules changed")
    parser.add_argument("--acknowledge-warn", action="store_true", help="accept WARN results without running --full")
    parser.add_argument("--json", action="store_true", help="emit machine-readable JSON only")
    return parser.parse_args(argv)


def failure_report(base, error):
    check = {
        "name": "git-diff",
        "status": FAIL,
        "summary": "could not inspect the diff against the requested base",
        "duration_ms": 0,
        "remediation": "run `git fetch origin dev`, then retry from a branch based on origin/dev",
        "details": str(error),
    }
    return {
        "base": base,
        "merge_base": None,
        "changed_files": [],
        "checks": [check],
        "failed": True,
        "warnings": 0,
        "unacknowledged_warnings": False,
        "exit_code": 1,
    }


def emit_report(report, as_json):
    if as_json:
        print(json.dumps(report, indent=2))
    else:
        print_human(report)
    return report["exit_code"]


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        merge_base = resolve_merge_base(args.base)
        paths = changed_paths(merge_base)
    except (RuntimeError, ValueError) as error:
        return emit_report(failure_report(args.base, error), args.json)
    checks = build_checks(paths, args.full)
    report = {
        "base": args.base,
        "merge_base": merge_base,
        "changed_files": paths,
        "checks": checks,
        **outcome(checks, args.acknowledge_warn),
    }
    return emit_report(report, args.json)


if __name__ == "__main__":
    raise SystemExit(main())
