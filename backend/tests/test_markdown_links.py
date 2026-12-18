import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "markdown_links.py"


def test_local_markdown_links_resolve():
    result = subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "all local markdown links resolve" in result.stdout


def test_heading_slugs_track_markdown_headings():
    import importlib.util
    spec = importlib.util.spec_from_file_location("markdown_links", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.slugify("Story video") == "story-video"
    assert module.slugify("Hebrew") == "hebrew"
    fixture = SCRIPT.parents[1] / "tests" / "fixtures" / "rtl_headings.md"
    assert "hebrew" in module.headings(fixture)
