import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "prose_lint.py"


def run_lint(text):
    tmp = Path("/tmp/prose_lint_case.md")
    tmp.write_text(text)
    r = subprocess.run([sys.executable, str(SCRIPT), str(tmp)], capture_output=True, text=True)
    return r.stdout, r.returncode


def test_flags_not_x_but_y():
    out, rc = run_lint("It's not just about scoring, but about winning.")
    assert rc == 1 and "not-x-but-y" in out


def test_flags_chatbot_residue():
    out, rc = run_lint("I hope this helps! Let me know if you need more.")
    assert rc == 1 and "chatbot-residue" in out


def test_flags_slop_vocab():
    out, rc = run_lint("Let's delve into how teams leverage spacing.")
    assert rc == 1 and "slop-vocab" in out


def test_clean_analyst_prose_passes():
    text = ("Brooklyn can open about $47M in space. The catch is Cam Thomas. "
            "His hold cuts it to $26M. Renounce him and they are a max-slot team.")
    out, rc = run_lint(text)
    assert rc == 0, out


def test_emdash_density_is_rate_not_single():
    single, rc1 = run_lint("The answer is yes — barely. One dash is fine.")
    assert rc1 == 0
    many, rc2 = run_lint(" — ".join(["segment"] * 6))
    assert rc2 == 1 and "em-dash-density" in many


def test_announcing_coverage_flagged():
    out, rc = run_lint("This answer will explore the Nets cap situation in detail.")
    assert rc == 1 and "announcing-coverage" in out
