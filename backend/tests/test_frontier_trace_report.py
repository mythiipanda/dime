import gzip
import importlib.util
import json
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts" / "frontier_trace_report.py"
SPEC = importlib.util.spec_from_file_location("frontier_trace_report", SCRIPT)
frontier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(frontier)


def write_sse(path, answer, input_tokens=100):
    path.write_text(
        "event: usage\n"
        + "data: {\"input\": " + str(input_tokens) + ",\"output\": 20,\"generationMs\": 1000}\n\n"
        + "event: tool_call\n"
        + "data: {\"name\":\"get_cap_ledger\"}\n\n"
        + "event: answer\n"
        + "data: " + json.dumps({"text": answer}) + "\n\n"
    )


def test_drill_report_scores_exact_capsheet(tmp_path):
    run = tmp_path / "runs-g1"
    run.mkdir()
    meta = {"id": "rc2-capsheet", "started": 1, "ended": 4, "wall_s": 3.0, "outcome": "stream_closed"}
    (run / "rc2-capsheet.meta.json").write_text(json.dumps(meta))
    answer = "Payroll is $206,935,956, first apron is $209,015,000, and room is $2,079,044."
    write_sse(run / "rc2-capsheet.sse", answer)
    report = frontier.build_report(drill_root=tmp_path)
    row = next(item for item in report["drill"]["families"] if item["cohort"] == "g-runs")
    assert row["family"] == "rc2-capsheet"
    assert row["correctness_rate"] == 1.0
    assert row["completion_rate"] == 1.0
    assert row["input_tokens_median"] == 100
    assert row["wall_s_median"] == 3.0


def test_drill_usage_uses_cumulative_terminal_values(tmp_path):
    run = tmp_path / "runs-d1"
    run.mkdir()
    (run / "rc3-fast.meta.json").write_text(json.dumps({"id": "rc3-fast", "wall_s": 2.0}))
    (run / "rc3-fast.sse").write_text(
        "event: usage\n"
        + "data: {\"input\": 100,\"output\": 5,\"generationMs\": 500}\n\n"
        + "event: usage\n"
        + "data: {\"input\": 180,\"output\": 9,\"generationMs\": 900}\n\n"
        + "event: answer\n"
        + "data: {\"text\":\"Luka Dončić averages 35.8 points per game.\"}\n\n"
    )
    report = frontier.build_report(drill_root=tmp_path)
    row = next(item for item in report["drill"]["families"] if item["cohort"] == "d-runs")
    assert row["input_tokens_median"] == 180
    assert row["output_tokens_median"] == 9
    assert row["generation_s_median"] == 0.9
    assert row["correctness_rate"] == 1.0


def test_dab_report_quarantines_infra_and_summarizes_dispersion(tmp_path):
    files = {
        "run-metadata.json": json.dumps({"model": "test-model"}),
        "results.json": json.dumps({
            "summary": {"infra_failed_task_ids": ["bad"]},
            "tasks": [
                {"task_id": "good", "difficulty": "medium", "track": "trade_analysis", "weighted_pass_rate": 0.8, "deterministic_anchor_acc": 1.0, "all_pass": False},
                {"task_id": "bad", "difficulty": "medium", "track": "trade_analysis", "weighted_pass_rate": 0.0, "deterministic_anchor_acc": 0.0, "all_pass": False},
            ],
        }),
        "responses_dime-v2.jsonl": "{\"id\":\"good\",\"latency_s\":25,\"answer_text\":\"ok\"}\n{\"id\":\"bad\",\"latency_s\":30,\"answer_text\":\"\"}\n",
    }
    archive = {"format": "dab-run-history-v1", "files": files}
    with gzip.open(tmp_path / "run.json.gz", "wt", encoding="utf-8") as handle:
        json.dump(archive, handle)
    report = frontier.build_report(dab_history=tmp_path, min_task_repeats=1)
    assert report["dab"]["overall"]["runs"] == 2
    assert report["dab"]["overall"]["scored_runs"] == 1
    assert report["dab"]["overall"]["infra_failed_runs"] == 1
    assert report["dab"]["overall"]["weighted_pass_mean"] == 0.8
    assert report["dab"]["by_difficulty"][0]["difficulty"] == "medium"
    assert report["dab"]["task_dispersion"][0]["task_id"] == "good"


def test_missing_drill_stream_counts_as_failed_outcome(tmp_path):
    run = tmp_path / "runs-d2"
    run.mkdir()
    (run / "rc2-capsheet.meta.json").write_text(json.dumps({"id": "rc2-capsheet", "wall_s": 4.0}))
    report = frontier.build_report(drill_root=tmp_path)
    row = next(item for item in report["drill"]["families"] if item["cohort"] == "d-runs")
    assert row["correctness_scored_runs"] == 1
    assert row["correctness_rate"] == 0.0
    assert row["completion_rate"] == 0.0
    assert row["correct_given_completion_rate"] is None
