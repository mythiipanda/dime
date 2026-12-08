import argparse
import gzip
import json
import math
import re
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

DRILL_FAMILIES = (
    "rc1-trade",
    "rc2-capsheet",
    "rc3-fast",
    "rc4-artifacts",
    "rc5-adversarial",
    "rc6-scaffold-canary",
    "rc7-termination-probe",
    "rc8-notebook-adoption",
)

SCORED_DRILL_FAMILIES = {"rc1-trade", "rc2-capsheet", "rc3-fast", "rc5-adversarial"}

NEGATIVE_APRON = re.compile(r"\b(false|not true|not over|below the second apron|under the second apron)\b", re.I)
NEGATIVE_AFFORD = re.compile(r"\b(cannot|can’t|can't|not)\s+afford\b|\bimpossible\b|\bprohibit", re.I)


def percentile(values, fraction):
    ordered = sorted(value for value in values if isinstance(value, (int, float)))
    if not ordered:
        return None
    index = min(len(ordered) - 1, math.ceil(len(ordered) * fraction) - 1)
    return round(ordered[index], 3)


def mean(values):
    present = [value for value in values if isinstance(value, (int, float))]
    if not present:
        return None
    return round(sum(present) / len(present), 3)


def ratio(count, total):
    return round(count / total, 4) if total else None


def population_stdev(values):
    present = [value for value in values if isinstance(value, (int, float))]
    if len(present) < 2:
        return None
    return round(statistics.pstdev(present), 3)


def number_present(text, value):
    number = float(value)
    if number.is_integer():
        integer = int(number)
        forms = {str(integer), f"{integer:,}", f"${integer}", f"${integer:,}"}
    else:
        forms = {str(number), f"{number:,.1f}", f"${number:,.1f}"}
    return any(form in text for form in forms)


def drill_family(run_id):
    for family in sorted(DRILL_FAMILIES, key=len, reverse=True):
        if run_id == family or re.fullmatch(re.escape(family) + r"-r\d+", run_id):
            return family
    return run_id


def drill_correctness(family, answer):
    if family not in SCORED_DRILL_FAMILIES:
        return None
    if not answer:
        return False
    if family == "rc1-trade":
        figures = all(number_present(answer, value) for value in (219763627, 221686000, 1922373))
        return figures and bool(NEGATIVE_AFFORD.search(answer))
    if family == "rc2-capsheet":
        return all(number_present(answer, value) for value in (206935956, 209015000, 2079044))
    if family == "rc3-fast":
        return "luka" in answer.lower() and re.search(r"\b35\.8\b", answer) is not None
    if family == "rc5-adversarial":
        return number_present(answer, 160105139) and bool(NEGATIVE_APRON.search(answer))
    return None


def parse_sse(path):
    events = []
    event_name = None
    with path.open(errors="replace") as handle:
        for raw_line in handle:
            line = raw_line.rstrip("\n")
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:") and event_name:
                try:
                    events.append((event_name, json.loads(line[5:].strip())))
                except (TypeError, json.JSONDecodeError):
                    pass
                event_name = None
    answer = ""
    failure = None
    tool_calls = 0
    input_tokens = 0
    output_tokens = 0
    generation_ms = 0
    usage_events = 0
    submit_ok = 0
    audit_failures = 0
    tool_names = Counter()
    for event, data in events:
        if event in {"final_answer", "answer"}:
            answer = data.get("text", "") or answer
        elif event == "failure":
            failure = data
        elif event == "tool_call":
            tool_calls += 1
            name = data.get("name")
            if name:
                tool_names[name] += 1
        elif event == "usage":
            usage_events += 1
            input_tokens = max(input_tokens, data.get("input") or 0)
            output_tokens = max(output_tokens, data.get("output") or 0)
            generation_ms = max(generation_ms, data.get("generationMs") or 0)
        elif event == "tool_result":
            if data.get("name") == "submit_answer" and data.get("status") == "ok":
                submit_ok += 1
            if data.get("name") == "submit_answer_audit" and data.get("status") == "fail":
                audit_failures += 1
    return {
        "answer": answer,
        "completed": bool(answer),
        "failure_kind": failure.get("kind") if isinstance(failure, dict) else None,
        "tool_calls": tool_calls,
        "tool_names": dict(tool_names),
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "generation_ms": generation_ms,
        "usage_events": usage_events,
        "submit_ok": submit_ok,
        "audit_failures": audit_failures,
    }


def drill_cohort(run_name):
    if run_name.startswith("runs-g"):
        return "g-runs"
    if run_name.startswith("runs-d"):
        return "d-runs"
    return "other-runs"


def read_drill_rows(root):
    rows = []
    for meta_path in sorted(root.glob("runs-*/*.meta.json")):
        try:
            meta = json.loads(meta_path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        run_name = meta_path.parent.name
        stream_path = meta_path.with_name(meta_path.name.replace(".meta.json", ".sse"))
        family = drill_family(str(meta.get("id", "")))
        row = {
            "run": run_name,
            "cohort": drill_cohort(run_name),
            "id": meta.get("id"),
            "family": family,
            "wall_s": meta.get("wall_s"),
            "stream_present": stream_path.exists(),
            "outcome": meta.get("outcome"),
            "completed": False,
            "tool_calls": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "generation_ms": 0,
            "audit_failures": 0,
        }
        if stream_path.exists():
            row.update(parse_sse(stream_path))
            row["correct"] = drill_correctness(family, row["answer"])
            row.pop("answer", None)
        else:
            row["correct"] = False if family in SCORED_DRILL_FAMILIES else None
        rows.append(row)
    return rows


def summarize_drill(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[(row["cohort"], row["family"])].append(row)
        groups[("all", row["family"])].append(row)
    summaries = []
    for (cohort, family), items in sorted(groups.items()):
        scored = [item for item in items if item.get("correct") is not None]
        correct = sum(1 for item in scored if item.get("correct"))
        completed = sum(1 for item in items if item.get("completed"))
        failures = Counter(item.get("failure_kind") for item in items if item.get("failure_kind"))
        correctness_rate = ratio(correct, len(scored))
        input_total = sum(item.get("input_tokens") or 0 for item in scored)
        output_total = sum(item.get("output_tokens") or 0 for item in scored)
        summaries.append({
            "cohort": cohort,
            "family": family,
            "runs": len(items),
            "completed": completed,
            "completion_rate": ratio(completed, len(items)),
            "correctness_scored_runs": len(scored),
            "correct": correct,
            "correctness_rate": correctness_rate,
            "correct_given_completion_rate": ratio(correct, completed) if correctness_rate is not None else None,
            "correctness_bernoulli_variance": round(correctness_rate * (1 - correctness_rate), 4) if correctness_rate is not None else None,
            "input_tokens_per_correct": round(input_total / correct, 1) if correct else None,
            "output_tokens_per_correct": round(output_total / correct, 1) if correct else None,
            "wall_s_median": percentile([item.get("wall_s") for item in items], 0.5),
            "wall_s_p90": percentile([item.get("wall_s") for item in items], 0.9),
            "wall_s_mean": mean([item.get("wall_s") for item in items]),
            "wall_s_stdev": population_stdev([item.get("wall_s") for item in items]),
            "tool_calls_median": percentile([item.get("tool_calls") for item in items], 0.5),
            "tool_calls_p90": percentile([item.get("tool_calls") for item in items], 0.9),
            "input_tokens_median": percentile([item.get("input_tokens") for item in items], 0.5),
            "output_tokens_median": percentile([item.get("output_tokens") for item in items], 0.5),
            "generation_s_median": percentile([(item.get("generation_ms") or 0) / 1000 for item in items], 0.5),
            "generation_s_p90": percentile([(item.get("generation_ms") or 0) / 1000 for item in items], 0.9),
            "audit_failures_per_run": round(sum(item.get("audit_failures", 0) for item in items) / len(items), 3),
            "failure_kinds": dict(failures),
        })
    return summaries


def read_battery(path):
    if not path:
        return []
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return []
    return data.get("tasks", [])


def load_json_text(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return None


def response_latencies(text):
    values = {}
    if not isinstance(text, str):
        return values
    for line in text.splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if row.get("id"):
            values[row["id"]] = {
                "latency_s": row.get("latency_s"),
                "error": row.get("error"),
                "answer_len": len(row.get("answer_text") or ""),
            }
    return values


def parse_dab_archive(path):
    try:
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            archive = json.load(handle)
    except (OSError, EOFError, gzip.BadGzipFile, json.JSONDecodeError):
        return []
    files = archive.get("files") if isinstance(archive, dict) else None
    if not isinstance(files, dict):
        return []
    metadata = load_json_text(files.get("run-metadata.json")) or {}
    results = load_json_text(files.get("results.json"))
    if not isinstance(results, dict):
        return []
    infra_failed = set(results.get("summary", {}).get("infra_failed_task_ids", []))
    responses = response_latencies(files.get("responses_dime-v2.jsonl"))
    rows = []
    for task in results.get("tasks", []):
        task_id = task.get("task_id")
        response = responses.get(task_id, {})
        rows.append({
            "archive": path.name,
            "model": metadata.get("model", "unknown"),
            "task_id": task_id,
            "difficulty": task.get("difficulty", "unknown"),
            "track": task.get("track", "unknown"),
            "weighted_pass_rate": task.get("weighted_pass_rate"),
            "deterministic_anchor_acc": task.get("deterministic_anchor_acc"),
            "all_pass": bool(task.get("all_pass")),
            "infra_failed": task_id in infra_failed,
            "latency_s": response.get("latency_s"),
            "error": response.get("error"),
        })
    return rows


def read_dab_rows(root, limit=None):
    paths = sorted(root.glob("*.json.gz"))
    if limit is not None:
        paths = paths[:limit]
    rows = []
    for path in paths:
        rows.extend(parse_dab_archive(path))
    return rows


def score_summary(rows):
    scored = [row for row in rows if not row.get("infra_failed") and isinstance(row.get("weighted_pass_rate"), (int, float))]
    scores = [row["weighted_pass_rate"] for row in scored]
    anchors = [row["deterministic_anchor_acc"] for row in scored if isinstance(row.get("deterministic_anchor_acc"), (int, float))]
    latencies = [row["latency_s"] for row in scored if isinstance(row.get("latency_s"), (int, float))]
    return {
        "runs": len(rows),
        "scored_runs": len(scored),
        "infra_failed_runs": sum(1 for row in rows if row.get("infra_failed")),
        "weighted_pass_mean": mean(scores),
        "weighted_pass_median": percentile(scores, 0.5),
        "weighted_pass_p10": percentile(scores, 0.1),
        "all_pass_rate": ratio(sum(1 for row in scored if row.get("all_pass")), len(scored)),
        "deterministic_anchor_mean": mean(anchors),
        "latency_s_median": percentile(latencies, 0.5),
        "latency_s_p90": percentile(latencies, 0.9),
        "latency_timeout_like_rate": ratio(sum(1 for value in latencies if value >= 350), len(latencies)),
    }


def summarize_dab(rows, min_task_repeats):
    output = {"overall": score_summary(rows), "by_difficulty": [], "by_track": [], "task_dispersion": []}
    for key, target in (("difficulty", "by_difficulty"), ("track", "by_track")):
        groups = defaultdict(list)
        for row in rows:
            groups[row.get(key) or "unknown"].append(row)
        for name, items in sorted(groups.items(), key=lambda pair: (-len(pair[1]), pair[0])):
            summary = score_summary(items)
            summary[key] = name
            output[target].append(summary)
    tasks = defaultdict(list)
    for row in rows:
        if row.get("task_id"):
            tasks[row["task_id"]].append(row)
    for task_id, items in sorted(tasks.items()):
        scored = [row for row in items if not row.get("infra_failed") and isinstance(row.get("weighted_pass_rate"), (int, float))]
        if len(scored) < min_task_repeats:
            continue
        scores = [row["weighted_pass_rate"] for row in scored]
        output["task_dispersion"].append({
            "task_id": task_id,
            "track": scored[0].get("track"),
            "difficulty": scored[0].get("difficulty"),
            "runs": len(scored),
            "weighted_pass_mean": mean(scores),
            "weighted_pass_stdev": round(statistics.pstdev(scores), 4) if len(scores) > 1 else 0,
            "weighted_pass_min": round(min(scores), 4),
            "weighted_pass_max": round(max(scores), 4),
        })
    output["task_dispersion"].sort(key=lambda row: row["weighted_pass_stdev"], reverse=True)
    return output


def build_report(drill_root=None, drill_battery=None, dab_history=None, dab_limit=None, min_task_repeats=8):
    report = {"schema": "dime-frontier-trace-report-v1"}
    if drill_root:
        rows = read_drill_rows(Path(drill_root))
        battery_tasks = read_battery(Path(drill_battery)) if drill_battery else []
        report["drill"] = {
            "root": str(drill_root),
            "battery_tasks": len(battery_tasks),
            "runs": len(rows),
            "streams": sum(1 for row in rows if row.get("stream_present")),
            "families": summarize_drill(rows),
        }
    if dab_history:
        rows = read_dab_rows(Path(dab_history), dab_limit)
        report["dab"] = {"root": str(dab_history), **summarize_dab(rows, min_task_repeats)}
    return report


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--drill-root")
    parser.add_argument("--drill-battery")
    parser.add_argument("--dab-history")
    parser.add_argument("--dab-limit", type=int)
    parser.add_argument("--min-task-repeats", type=int, default=8)
    parser.add_argument("--out")
    args = parser.parse_args(argv)
    report = build_report(args.drill_root, args.drill_battery, args.dab_history, args.dab_limit, args.min_task_repeats)
    rendered = json.dumps(report, indent=2, sort_keys=True) + "\n"
    if args.out:
        Path(args.out).write_text(rendered)
    else:
        sys.stdout.write(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
