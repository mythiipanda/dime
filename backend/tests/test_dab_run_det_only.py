import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "scripts"))

import dab_run


def _args(**over):
    base = dict(
        model="nvidia:x", judge_model="j", judge_base_url="u", split="dev",
        data_dir=None, limit=None, tasks=None, workers=1,
        no_llm_judge=True, save_history=False, port=8000, timeout_s=420.0,
        out_name="t", host_log=None, keep_host=False,
    )
    base.update(over)
    import argparse
    return argparse.Namespace(**base)


def test_no_llm_judge_forwards_det_only():
    cmd = dab_run.eval_command(_args(no_llm_judge=True))
    assert "--no-llm-judge" in cmd
    assert "--det-only" in cmd


def test_judged_runs_do_not_force_det_only():
    cmd = dab_run.eval_command(_args(no_llm_judge=False))
    assert "--det-only" not in cmd
    assert "--no-llm-judge" not in cmd
